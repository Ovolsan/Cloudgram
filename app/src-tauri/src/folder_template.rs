//! The user-defined channel-title template that marks a Telegram channel as a
//! Cloudgram folder.
//!
//! Template semantics (case-insensitive, over the channel title):
//! - Without `*` or `?` the template is a *contains* pattern: a channel is a
//!   folder when its title contains the template text. The default `[TD]`
//!   therefore keeps the historical behaviour exactly. The display name is
//!   the title with every occurrence of the template (and the whitespace run
//!   that separates it from the name) removed.
//! - With wildcards the template must match the *whole* title. `*` matches any
//!   run of characters (possibly empty) and `?` exactly one character. The
//!   display name is the text captured by the first `*` (shortest capture,
//!   trimmed), falling back to the full title when that capture is empty.
//!
//! New folder titles: contains-mode appends `" " + template` (`"Name [TD]"`).
//! Wildcard mode replaces the first `*` with the name, removes every other `*`
//! and replaces every `?` with `_`, so the created title still matches.
//!
//! Channels whose About contains [`LEGACY_ABOUT_MARKER`] stay folders whatever
//! the template is, and so do channels already persisted as folders.
//!
//! The template is device-local and persisted as JSON in the app data dir.
//! Every backend path (folder scan, REST/WebDAV catalog, inventory names)
//! reads it through [`current`].

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, RwLock};

/// Historical and default title marker.
pub const DEFAULT_TEMPLATE: &str = "[TD]";
/// Compatibility marker written into new folder channels' About text.
pub const LEGACY_ABOUT_MARKER: &str = "[telegram-drive-folder]";
/// About text for newly created folder channels.
pub const FOLDER_ABOUT: &str = "Cloudgram Storage Folder\n[telegram-drive-folder]";
pub const MAX_TEMPLATE_CHARS: usize = 64;
const TEMPLATE_FILE: &str = "folder-template.v1.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Token {
    Literal(char),
    Star,
    Any,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FolderTemplate {
    raw: String,
    tokens: Vec<Token>,
    wildcard: bool,
}

fn eq_ci(a: char, b: char) -> bool {
    a == b || fold(a) == fold(b)
}

/// Case-insensitive form that also treats look-alike letters as equal, so
/// "[ТD]" typed with a Cyrillic "Т", or fullwidth brackets, still match "[TD]".
fn fold(c: char) -> char {
    let c = match c {
        '［' => '[',
        '］' => ']',
        '（' => '(',
        '）' => ')',
        '\u{00A0}' | '\u{2007}' | '\u{202F}' => ' ',
        other => other,
    };
    let lower = c.to_lowercase().next().unwrap_or(c);
    match lower {
        'а' => 'a',
        'в' => 'b',
        'е' | 'ё' => 'e',
        'к' => 'k',
        'м' => 'm',
        'н' => 'h',
        'о' => 'o',
        'р' => 'p',
        'с' => 'c',
        'т' => 't',
        'у' => 'y',
        'х' => 'x',
        'і' => 'i',
        other => other,
    }
}

impl Default for FolderTemplate {
    fn default() -> Self {
        Self::parse(DEFAULT_TEMPLATE).expect("default template is valid")
    }
}

impl FolderTemplate {
    /// Validate and compile a template. Leading/trailing whitespace is trimmed.
    pub fn parse(raw: &str) -> Result<Self, String> {
        let raw = raw.trim();
        if raw.is_empty() {
            return Err("[FOLDER_TEMPLATE_INVALID] The folder template cannot be empty".into());
        }
        if raw.chars().count() > MAX_TEMPLATE_CHARS {
            return Err(format!(
                "[FOLDER_TEMPLATE_INVALID] The folder template is longer than {MAX_TEMPLATE_CHARS} characters"
            ));
        }
        if raw.chars().any(char::is_control) {
            return Err(
                "[FOLDER_TEMPLATE_INVALID] The folder template contains control characters".into(),
            );
        }
        let tokens: Vec<Token> = raw
            .chars()
            .map(|character| match character {
                '*' => Token::Star,
                '?' => Token::Any,
                other => Token::Literal(other),
            })
            .collect();
        let wildcard = tokens
            .iter()
            .any(|token| !matches!(token, Token::Literal(_)));
        let has_literal = tokens
            .iter()
            .any(|token| matches!(token, Token::Literal(c) if !c.is_whitespace()));
        if !has_literal {
            return Err(
                "[FOLDER_TEMPLATE_INVALID] The folder template must contain some literal text"
                    .into(),
            );
        }
        if wildcard && !tokens.contains(&Token::Star) {
            return Err(
                "[FOLDER_TEMPLATE_INVALID] A template with '?' needs a '*' where the folder name goes"
                    .into(),
            );
        }
        Ok(Self {
            raw: raw.to_string(),
            tokens,
            wildcard,
        })
    }

    pub fn as_str(&self) -> &str {
        &self.raw
    }

    pub fn is_wildcard(&self) -> bool {
        self.wildcard
    }

    fn literal_chars(&self) -> Vec<char> {
        self.raw.chars().collect()
    }

    /// Start indices (in chars) of non-overlapping case-insensitive occurrences.
    fn occurrences(&self, title: &[char]) -> Vec<usize> {
        let needle = self.literal_chars();
        let mut found = Vec::new();
        if needle.is_empty() || title.len() < needle.len() {
            return found;
        }
        let mut index = 0;
        while index + needle.len() <= title.len() {
            if title[index..index + needle.len()]
                .iter()
                .zip(&needle)
                .all(|(a, b)| eq_ci(*a, *b))
            {
                found.push(index);
                index += needle.len();
            } else {
                index += 1;
            }
        }
        found
    }

    /// `table[i][j]`: `title[i..]` matches `tokens[j..]`.
    fn match_table(&self, title: &[char]) -> Vec<Vec<bool>> {
        let (n, m) = (title.len(), self.tokens.len());
        let mut table = vec![vec![false; m + 1]; n + 1];
        table[n][m] = true;
        for j in (0..m).rev() {
            for i in (0..=n).rev() {
                table[i][j] = match self.tokens[j] {
                    Token::Star => table[i][j + 1] || (i < n && table[i + 1][j]),
                    Token::Any => i < n && table[i + 1][j + 1],
                    Token::Literal(c) => i < n && eq_ci(title[i], c) && table[i + 1][j + 1],
                };
            }
        }
        table
    }

    pub fn matches(&self, title: &str) -> bool {
        let title: Vec<char> = title.chars().collect();
        if self.wildcard {
            self.match_table(&title)[0][0]
        } else {
            !self.occurrences(&title).is_empty()
        }
    }

    /// The folder's display name, or `None` when the title does not match.
    pub fn display_name(&self, title: &str) -> Option<String> {
        let chars: Vec<char> = title.chars().collect();
        let fallback = || title.trim().to_string();
        if !self.wildcard {
            let found = self.occurrences(&chars);
            if found.is_empty() {
                return None;
            }
            let needle_len = self.literal_chars().len();
            let mut remove = vec![false; chars.len()];
            for start in found {
                let end = start + needle_len;
                remove[start..end].iter_mut().for_each(|flag| *flag = true);
                let mut before = start;
                while before > 0 && chars[before - 1].is_whitespace() {
                    before -= 1;
                    remove[before] = true;
                }
                if before == start {
                    let mut after = end;
                    while after < chars.len() && chars[after].is_whitespace() {
                        remove[after] = true;
                        after += 1;
                    }
                }
            }
            let name: String = chars
                .iter()
                .zip(remove)
                .filter_map(|(c, removed)| (!removed).then_some(*c))
                .collect();
            let name = name.trim().to_string();
            return Some(if name.is_empty() { fallback() } else { name });
        }
        let table = self.match_table(&chars);
        if !table[0][0] {
            return None;
        }
        let (mut i, mut capture) = (0usize, None);
        for (j, token) in self.tokens.iter().enumerate() {
            match token {
                Token::Literal(_) | Token::Any => i += 1,
                Token::Star => {
                    // Shortest feasible run keeps the rest of the template matchable.
                    let end = (i..=chars.len())
                        .find(|&k| table[k][j + 1])
                        .unwrap_or(chars.len());
                    if capture.is_none() {
                        capture = Some(chars[i..end].iter().collect::<String>());
                    }
                    i = end;
                }
            }
        }
        let name = capture.unwrap_or_default().trim().to_string();
        Some(if name.is_empty() { fallback() } else { name })
    }

    /// Channel title for a folder named `name`.
    pub fn title_for(&self, name: &str) -> String {
        let name = name.trim();
        if !self.wildcard {
            return format!("{} {}", name, self.raw);
        }
        let mut title = String::new();
        let mut inserted = false;
        for token in &self.tokens {
            match token {
                Token::Literal(c) => title.push(*c),
                Token::Any => title.push('_'),
                Token::Star if !inserted => {
                    title.push_str(name);
                    inserted = true;
                }
                Token::Star => {}
            }
        }
        title.trim().to_string()
    }
}

static CURRENT: LazyLock<RwLock<FolderTemplate>> =
    LazyLock::new(|| RwLock::new(FolderTemplate::default()));
static STORE_PATH: RwLock<Option<PathBuf>> = RwLock::new(None);

/// The active template (the default until [`init`] loads a stored one).
pub fn current() -> FolderTemplate {
    CURRENT
        .read()
        .map(|value| value.clone())
        .unwrap_or_default()
}

/// Display name for a channel already known to be a folder (persisted or
/// About-marked): the active template first, then the default marker, else
/// the trimmed title.
pub fn display_name_lenient(title: &str) -> String {
    let template = current();
    template
        .display_name(title)
        .or_else(|| {
            (template.as_str() != DEFAULT_TEMPLATE)
                .then(FolderTemplate::default)
                .and_then(|default| default.display_name(title))
        })
        .unwrap_or_else(|| title.trim().to_string())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredTemplate {
    schema_version: u8,
    template: String,
}

fn load_from(path: &Path) -> FolderTemplate {
    match std::fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<StoredTemplate>(&bytes)
            .map_err(|error| error.to_string())
            .and_then(|stored| FolderTemplate::parse(&stored.template))
        {
            Ok(template) => template,
            Err(error) => {
                log::warn!("Stored folder template is invalid; using the default: {error}");
                FolderTemplate::default()
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => FolderTemplate::default(),
        Err(error) => {
            log::warn!("Folder template could not be read; using the default: {error}");
            FolderTemplate::default()
        }
    }
}

/// Load the persisted template. Called once during app setup.
pub fn init(app: &tauri::AppHandle) {
    use tauri::Manager;
    let path = match app.path().app_data_dir() {
        Ok(root) => root.join(TEMPLATE_FILE),
        Err(error) => {
            log::warn!("Folder template storage is unavailable: {error}");
            return;
        }
    };
    let template = load_from(&path);
    log::info!("Folder title template: '{}'", template.as_str());
    if let Ok(mut slot) = STORE_PATH.write() {
        *slot = Some(path);
    }
    if let Ok(mut value) = CURRENT.write() {
        *value = template;
    }
}

fn store(template: FolderTemplate) -> Result<(), String> {
    let path = STORE_PATH
        .read()
        .map_err(|_| "Folder template storage is unavailable".to_string())?
        .clone()
        .ok_or_else(|| "Folder template storage is unavailable".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(&StoredTemplate {
        schema_version: 1,
        template: template.as_str().to_string(),
    })
    .map_err(|error| error.to_string())?;
    crate::atomic_fs::write_private_atomic(&path, &bytes).map_err(|error| error.to_string())?;
    *CURRENT
        .write()
        .map_err(|_| "Folder template is unavailable".to_string())? = template;
    Ok(())
}

#[tauri::command]
pub fn cmd_get_folder_template() -> String {
    current().as_str().to_string()
}

/// Persist a new template. Rescan folders afterwards (`cmd_scan_folders`).
#[tauri::command]
pub fn cmd_set_folder_template(template: String) -> Result<(), String> {
    let parsed = FolderTemplate::parse(&template)?;
    log::info!("Folder title template changed to '{}'", parsed.as_str());
    store(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(raw: &str) -> FolderTemplate {
        FolderTemplate::parse(raw).unwrap()
    }

    #[test]
    fn default_template_keeps_historical_behaviour() {
        let template = FolderTemplate::default();
        assert!(!template.is_wildcard());
        assert!(template.matches("Photos [TD]"));
        assert!(template.matches("photos [td]"));
        assert!(template.matches("[TD]Photos"));
        assert!(!template.matches("Photos TD"));
        assert_eq!(template.display_name("Photos [TD]").unwrap(), "Photos");
        assert_eq!(template.display_name("Photos [td]").unwrap(), "Photos");
        assert_eq!(template.display_name("[TD] Photos").unwrap(), "Photos");
        assert_eq!(
            template.display_name("My [TD] Photos").unwrap(),
            "My Photos"
        );
        assert_eq!(template.display_name("[TD]").unwrap(), "[TD]");
        assert_eq!(template.display_name("Other"), None);
        assert_eq!(template.title_for("Photos"), "Photos [TD]");
    }

    #[test]
    fn wildcard_templates_capture_first_star() {
        let template = t("Drive: *");
        assert!(template.is_wildcard());
        assert!(template.matches("drive: Photos"));
        assert!(!template.matches("My drive: Photos"));
        assert_eq!(template.display_name("Drive:  Photos ").unwrap(), "Photos");
        assert_eq!(template.title_for("Photos"), "Drive: Photos");

        let template = t("* (cloud)");
        assert_eq!(template.display_name("Docs (Cloud)").unwrap(), "Docs");
        assert_eq!(template.display_name("Docs"), None);

        let template = t("*-*");
        assert_eq!(template.display_name("a-b-c").unwrap(), "a");
        assert_eq!(template.title_for("x"), "x-");
        assert!(template.matches(&template.title_for("x")));
    }

    #[test]
    fn question_mark_matches_exactly_one_character() {
        let template = t("CG? *");
        assert!(template.matches("CG1 Music"));
        assert!(!template.matches("CG Music"));
        assert!(!template.matches("CG12 Music"));
        assert_eq!(template.display_name("cg1 Music").unwrap(), "Music");
        let created = template.title_for("Music");
        assert_eq!(created, "CG_ Music");
        assert_eq!(template.display_name(&created).unwrap(), "Music");
    }

    #[test]
    fn empty_capture_falls_back_to_title() {
        let template = t("Box*");
        assert_eq!(template.display_name("Box").unwrap(), "Box");
    }

    #[test]
    fn validation() {
        assert!(FolderTemplate::parse("").is_err());
        assert!(FolderTemplate::parse("   ").is_err());
        assert!(FolderTemplate::parse("*").is_err());
        assert!(FolderTemplate::parse("* *").is_err());
        assert!(FolderTemplate::parse("?x").is_err());
        assert!(FolderTemplate::parse(&"a".repeat(65)).is_err());
        assert!(FolderTemplate::parse(&"a".repeat(64)).is_ok());
        assert_eq!(t("  [CG]  ").as_str(), "[CG]");
    }

    #[test]
    fn unicode_case_insensitive() {
        let template = t("[Диск]");
        assert!(template.matches("Фото [ДИСК]"));
        assert_eq!(template.display_name("Фото [диск]").unwrap(), "Фото");
    }

    #[test]
    fn many_stars_do_not_blow_up() {
        let template = t("a*a*a*a*a*a*a*a*b");
        let title = "a".repeat(200);
        assert!(!template.matches(&title));
    }

    #[test]
    fn stored_template_round_trip() {
        let dir = std::env::temp_dir().join(format!("cg-template-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(TEMPLATE_FILE);
        assert_eq!(load_from(&path), FolderTemplate::default());
        std::fs::write(&path, br#"{"schemaVersion":1,"template":"Drive *"}"#).unwrap();
        assert_eq!(load_from(&path).as_str(), "Drive *");
        std::fs::write(&path, br#"{"schemaVersion":1,"template":"*"}"#).unwrap();
        assert_eq!(load_from(&path), FolderTemplate::default());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn look_alike_letters_match() {
        let template = FolderTemplate::parse("[TD]").unwrap();
        assert_eq!(
            template.display_name("Украина [ТD]").as_deref(),
            Some("Украина")
        );
        assert_eq!(
            template.display_name("Logos ［td］").as_deref(),
            Some("Logos")
        );
        assert!(template.display_name("Telegram Desktop").is_none());
    }
}
