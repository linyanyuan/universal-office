# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Keep Tauri Android bridge plugin class & @Command methods under R8 release optimization
-keep @app.tauri.annotation.TauriPlugin class com.uoffice.desktop.** { *; }
-keep @app.tauri.annotation.InvokeArg class com.uoffice.desktop.** { *; }
-keep class com.uoffice.desktop.AndroidSystemPlugin { *; }
-keep class com.uoffice.desktop.AndroidSystemPlugin$* { *; }
-keep class com.uoffice.desktop.ReminderReceiver { *; }
-keep class com.uoffice.desktop.ReminderBootReceiver { *; }
-keep class com.uoffice.desktop.ReminderStore { *; }
-keep class com.uoffice.desktop.ReminderStore$* { *; }