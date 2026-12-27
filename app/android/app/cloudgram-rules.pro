# Cloudgram: the Rust side calls these classes through JNI by name, so R8 must
# keep their names and static bridge methods (MainActivity companion @JvmStatic
# methods, UploadForegroundService.startService/updateService/stopService).
# Picked up by the generated build.gradle.kts (fileTree "**/*.pro").
-keep class com.ovolsan.cloudgram.MainActivity { *; }
-keep class com.ovolsan.cloudgram.MainActivity$Companion { *; }
-keep class com.ovolsan.cloudgram.UploadForegroundService { *; }
-keep class com.ovolsan.cloudgram.UploadForegroundService$Companion { *; }
-keep class com.ovolsan.cloudgram.PlayerActivity { *; }
