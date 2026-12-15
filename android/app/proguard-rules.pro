# ProGuard / R8 Keep Rules for INFDEV Mobile Voxel Engine

# Preserve Capacitor Bridge, Plugins, and @PluginMethod / @JavascriptInterface annotations
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve app Activity and custom plugins
-keep class com.infdev.voxelengine.** { *; }
-keepclassmembers class com.infdev.voxelengine.** {
    public *;
}

# Google Play Integrity & Play Core
-keep class com.google.android.play.core.integrity.** { *; }
-dontwarn com.google.android.play.core.integrity.**

# Jetpack WindowManager (Multi-Window & Display Features)
-keep class androidx.window.** { *; }
-dontwarn androidx.window.**

# Keep attributes for WebView / diagnostic stack traces
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable
