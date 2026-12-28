//! Resilient dialog enumeration shared by the folder scan and the REST/WebDAV
//! catalog.
//!
//! `DialogIter::next` only advances its offsets after a successful request,
//! so retrying `next` on the same iterator resumes the walk where it failed.
//! FLOOD_WAIT is honoured (bounded per wait and in total); transient network
//! and server errors are retried with a short backoff; anything else stops
//! the walk and is reported to the caller, which decides how to merge.

use grammers_client::client::dialogs::DialogIter;
use grammers_client::types::{Dialog, Peer};
use grammers_client::InvocationError;
use grammers_tl_types as tl;
use std::time::Duration;

/// What to do after a failed dialog request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Retry {
    After(Duration),
    GiveUp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Failure {
    /// FLOOD_WAIT and friends, with the server's seconds.
    Wait(u32),
    /// Network, transport or Telegram 5xx: retry soon.
    Transient,
    /// Request errors that will not change on retry.
    Fatal,
}

pub(crate) fn classify(error: &InvocationError) -> Failure {
    match error {
        InvocationError::Rpc(rpc) if rpc.code == 420 => Failure::Wait(rpc.value.unwrap_or(1)),
        InvocationError::Rpc(rpc) if rpc.code >= 500 || rpc.code == -500 => Failure::Transient,
        InvocationError::Rpc(rpc)
            if rpc.name.contains("TIMEOUT") || rpc.name == "MSG_WAIT_FAILED" =>
        {
            Failure::Transient
        }
        InvocationError::Rpc(_) | InvocationError::InvalidDc => Failure::Fatal,
        InvocationError::Io(_)
        | InvocationError::Transport(_)
        | InvocationError::Dropped
        | InvocationError::Deserialize(_) => Failure::Transient,
        // Authorization-key negotiation with another DC: retryable.
        _ => Failure::Transient,
    }
}

/// Bounded retry policy for one dialog walk.
#[derive(Debug, Clone)]
pub(crate) struct RetryBudget {
    max_attempts_per_step: u32,
    max_single_wait: Duration,
    max_total_wait: Duration,
    attempts: u32,
    waited: Duration,
}

impl RetryBudget {
    pub(crate) fn new(
        max_attempts_per_step: u32,
        max_single_wait: Duration,
        max_total_wait: Duration,
    ) -> Self {
        Self {
            max_attempts_per_step,
            max_single_wait,
            max_total_wait,
            attempts: 0,
            waited: Duration::ZERO,
        }
    }

    /// Interactive folder scans: at most 5 tries per page, single waits up
    /// to 60 s and 120 s of waiting in total.
    pub(crate) fn interactive() -> Self {
        Self::new(5, Duration::from_secs(60), Duration::from_secs(120))
    }

    /// A step succeeded: the next page gets a fresh attempt count.
    pub(crate) fn reset_step(&mut self) {
        self.attempts = 0;
    }

    pub(crate) fn decide(&mut self, failure: Failure) -> Retry {
        self.attempts += 1;
        if self.attempts >= self.max_attempts_per_step {
            return Retry::GiveUp;
        }
        let delay = match failure {
            Failure::Fatal => return Retry::GiveUp,
            Failure::Wait(seconds) => {
                // One extra second covers server-side rounding.
                let delay = Duration::from_secs(u64::from(seconds) + 1);
                if delay > self.max_single_wait {
                    return Retry::GiveUp;
                }
                delay
            }
            Failure::Transient => Duration::from_millis(500 * (1u64 << self.attempts.min(4))),
        };
        if self.waited + delay > self.max_total_wait {
            return Retry::GiveUp;
        }
        self.waited += delay;
        Retry::After(delay)
    }
}

/// `next()` with retries. The returned error string keeps the FLOOD_WAIT
/// marker format used elsewhere (`map_error`).
pub(crate) async fn next_dialog(
    iter: &mut DialogIter,
    budget: &mut RetryBudget,
) -> Result<Option<Dialog>, String> {
    loop {
        match iter.next().await {
            Ok(dialog) => {
                budget.reset_step();
                return Ok(dialog);
            }
            Err(error) => {
                let failure = classify(&error);
                match budget.decide(failure) {
                    Retry::After(delay) => {
                        log::warn!(
                            "[SCAN] Dialog page failed ({error}); retrying in {:?} ({failure:?})",
                            delay
                        );
                        tokio::time::sleep(delay).await;
                    }
                    Retry::GiveUp => {
                        log::warn!("[SCAN] Dialog walk stopped: {error} ({failure:?})");
                        return Err(crate::commands::utils::map_error(error));
                    }
                }
            }
        }
    }
}

/// Invoke one raw request with the same retry policy.
pub(crate) async fn invoke_with_retry<R: tl::RemoteCall>(
    client: &grammers_client::Client,
    request: &R,
    budget: &mut RetryBudget,
) -> Result<R::Return, String> {
    loop {
        match client.invoke(request).await {
            Ok(value) => {
                budget.reset_step();
                return Ok(value);
            }
            Err(error) => match budget.decide(classify(&error)) {
                Retry::After(delay) => {
                    log::warn!("[SCAN] Request failed ({error}); retrying in {:?}", delay);
                    tokio::time::sleep(delay).await;
                }
                Retry::GiveUp => return Err(crate::commands::utils::map_error(error)),
            },
        }
    }
}

const ARCHIVE_PAGE: i32 = 100;

fn message_key(message: &tl::enums::Message) -> Option<(i32, i32, i64)> {
    let (id, peer, date) = match message {
        tl::enums::Message::Message(m) => (m.id, &m.peer_id, m.date),
        tl::enums::Message::Service(m) => (m.id, &m.peer_id, m.date),
        tl::enums::Message::Empty(_) => return None,
    };
    Some((id, date, peer_bare_id(peer)))
}

fn peer_bare_id(peer: &tl::enums::Peer) -> i64 {
    match peer {
        tl::enums::Peer::User(user) => user.user_id,
        tl::enums::Peer::Chat(chat) => chat.chat_id,
        tl::enums::Peer::Channel(channel) => channel.channel_id,
    }
}

fn input_peer(
    peer: &tl::enums::Peer,
    chats: &[tl::enums::Chat],
    users: &[tl::enums::User],
) -> tl::enums::InputPeer {
    match peer {
        tl::enums::Peer::Channel(channel) => chats
            .iter()
            .find_map(|chat| match chat {
                tl::enums::Chat::Channel(c) if c.id == channel.channel_id => {
                    Some(tl::enums::InputPeer::Channel(tl::types::InputPeerChannel {
                        channel_id: c.id,
                        access_hash: c.access_hash.unwrap_or(0),
                    }))
                }
                _ => None,
            })
            .unwrap_or(tl::enums::InputPeer::Empty),
        tl::enums::Peer::Chat(chat) => tl::enums::InputPeer::Chat(tl::types::InputPeerChat {
            chat_id: chat.chat_id,
        }),
        tl::enums::Peer::User(user) => users
            .iter()
            .find_map(|candidate| match candidate {
                tl::enums::User::User(u) if u.id == user.user_id => {
                    Some(tl::enums::InputPeer::User(tl::types::InputPeerUser {
                        user_id: u.id,
                        access_hash: u.access_hash.unwrap_or(0),
                    }))
                }
                _ => None,
            })
            .unwrap_or(tl::enums::InputPeer::Empty),
    }
}

/// Result of a raw dialog walk.
pub(crate) struct DialogWalk {
    /// Channel, group and user peers in walk order, without duplicates.
    pub peers: Vec<Peer>,
    /// Dialogs returned by Telegram.
    pub seen: usize,
    /// `count` reported by Telegram, when it sent one.
    pub total: Option<usize>,
    /// The walk reached an empty page or the full list.
    pub complete: bool,
}

const WALK_MAX_PAGES: usize = 200;

/// Walk one dialog folder (`None`/`Some(0)` main list, `Some(1)` archive)
/// with raw `messages.getDialogs` pages.
///
/// Unlike `DialogIter`, a page shorter than the requested limit does not end
/// the walk: Telegram often returns fewer dialogs than asked for while more
/// remain, which used to cut folder discovery short. The walk ends on an
/// empty page, when a page adds nothing new, or when the offset stops moving.
pub(crate) async fn walk_dialog_peers(
    client: &grammers_client::Client,
    budget: &mut RetryBudget,
    folder_id: Option<i32>,
) -> Result<DialogWalk, String> {
    let mut request = tl::functions::messages::GetDialogs {
        exclude_pinned: false,
        folder_id,
        offset_date: 0,
        offset_id: 0,
        offset_peer: tl::enums::InputPeer::Empty,
        limit: ARCHIVE_PAGE,
        hash: 0,
    };
    let mut peers = Vec::new();
    let mut known_peers = std::collections::HashSet::new();
    let mut seen_dialogs = std::collections::HashSet::new();
    let mut total = None;
    let mut complete = false;
    let mut last_offset = None;
    for _ in 0..WALK_MAX_PAGES {
        let response = invoke_with_retry(client, &request, budget).await?;
        let (dialogs, messages, chats, users, full_list) = match response {
            tl::enums::messages::Dialogs::Dialogs(d) => {
                (d.dialogs, d.messages, d.chats, d.users, true)
            }
            tl::enums::messages::Dialogs::Slice(d) => {
                total = usize::try_from(d.count).ok();
                (d.dialogs, d.messages, d.chats, d.users, false)
            }
            tl::enums::messages::Dialogs::NotModified(_) => {
                complete = true;
                break;
            }
        };
        for chat in &chats {
            let (tl::enums::Chat::Channel(tl::types::Channel { id, .. })
            | tl::enums::Chat::ChannelForbidden(tl::types::ChannelForbidden { id, .. })) = chat
            else {
                continue;
            };
            if known_peers.insert(*id) {
                peers.push(Peer::from_raw(chat.clone()));
            }
        }
        for user in &users {
            if let tl::enums::User::User(raw) = user {
                if known_peers.insert(raw.id) {
                    peers.push(Peer::User(grammers_client::types::User::from_raw(
                        user.clone(),
                    )));
                }
            }
        }
        let mut new_dialogs = 0usize;
        for dialog in &dialogs {
            if let tl::enums::Dialog::Dialog(d) = dialog {
                if seen_dialogs.insert(peer_bare_id(&d.peer)) {
                    new_dialogs += 1;
                }
            }
        }
        if full_list || dialogs.is_empty() {
            complete = true;
            break;
        }
        if new_dialogs == 0 {
            log::warn!("[SCAN] Dialog page added nothing new; stopping");
            complete = total.is_none_or(|total| seen_dialogs.len() >= total);
            break;
        }
        let Some((last, date)) = dialogs.iter().rev().find_map(|dialog| {
            let tl::enums::Dialog::Dialog(d) = dialog else {
                return None;
            };
            let peer = peer_bare_id(&d.peer);
            messages
                .iter()
                .filter_map(message_key)
                .find(|(id, _, message_peer)| *id == d.top_message && *message_peer == peer)
                .map(|(_, date, _)| (d, date))
        }) else {
            complete = total.is_none_or(|total| seen_dialogs.len() >= total);
            break;
        };
        let last_peer = peer_bare_id(&last.peer);
        let offset = (date, last.top_message, last_peer);
        if last_offset == Some(offset) {
            log::warn!("[SCAN] Dialog pagination made no progress; stopping");
            complete = total.is_none_or(|total| seen_dialogs.len() >= total);
            break;
        }
        last_offset = Some(offset);
        request.exclude_pinned = true;
        request.offset_date = date;
        request.offset_id = last.top_message;
        request.offset_peer = input_peer(&last.peer, &chats, &users);
    }
    Ok(DialogWalk {
        peers,
        seen: seen_dialogs.len(),
        total,
        complete,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flood_wait_is_respected_within_bounds() {
        let mut budget = RetryBudget::new(5, Duration::from_secs(60), Duration::from_secs(90));
        assert_eq!(
            budget.decide(Failure::Wait(10)),
            Retry::After(Duration::from_secs(11))
        );
        // A wait longer than the single-wait cap stops the walk.
        assert_eq!(budget.decide(Failure::Wait(120)), Retry::GiveUp);
    }

    #[test]
    fn total_wait_is_bounded() {
        let mut budget = RetryBudget::new(10, Duration::from_secs(60), Duration::from_secs(70));
        assert_eq!(
            budget.decide(Failure::Wait(49)),
            Retry::After(Duration::from_secs(50))
        );
        budget.reset_step();
        assert_eq!(budget.decide(Failure::Wait(29)), Retry::GiveUp);
    }

    #[test]
    fn attempts_per_step_are_bounded_and_reset() {
        let mut budget = RetryBudget::new(3, Duration::from_secs(60), Duration::from_secs(600));
        assert!(matches!(budget.decide(Failure::Transient), Retry::After(_)));
        assert!(matches!(budget.decide(Failure::Transient), Retry::After(_)));
        assert_eq!(budget.decide(Failure::Transient), Retry::GiveUp);
        budget.reset_step();
        assert!(matches!(budget.decide(Failure::Transient), Retry::After(_)));
    }

    #[test]
    fn fatal_errors_are_not_retried() {
        let mut budget = RetryBudget::interactive();
        assert_eq!(budget.decide(Failure::Fatal), Retry::GiveUp);
    }

    #[test]
    fn classification() {
        let rpc = |code: i32, name: &str, value: Option<u32>| {
            InvocationError::Rpc(grammers_mtsender::RpcError {
                code,
                name: name.to_string(),
                value,
                caused_by: None,
            })
        };
        assert_eq!(classify(&rpc(420, "FLOOD_WAIT", Some(7))), Failure::Wait(7));
        assert_eq!(classify(&rpc(500, "INTERNAL", None)), Failure::Transient);
        assert_eq!(classify(&rpc(400, "CHANNEL_INVALID", None)), Failure::Fatal);
        assert_eq!(classify(&InvocationError::Dropped), Failure::Transient);
    }
}
