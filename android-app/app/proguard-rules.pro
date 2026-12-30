-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod
-keep class fr.grinchtv.app.** { *; }
-keep class kotlinx.serialization.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn androidx.media3.**
-keepclassmembers class * {
    @kotlinx.serialization.SerialName <fields>;
}
-keepclassmembers class fr.grinchtv.app.data.** { *; }
-keep class androidx.media3.exoplayer.hls.** { *; }
