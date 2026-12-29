-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod
-keep class fr.grinchtv.app.** { *; }
-keepclassmembers class fr.grinchtv.app.** {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class kotlinx.serialization.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
