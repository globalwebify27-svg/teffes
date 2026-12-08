# Flutter Wrapper & Plugins
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }

# Preserve generic type signatures, annotations, and JavascriptInterface bridges
-keepattributes Signature,*Annotation*
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Gson & flutter_local_notifications (plugin uses Gson TypeToken & RuntimeTypeAdapterFactory without consumer rules)
-keep class com.google.gson.reflect.TypeToken { *; }
-keep class * extends com.google.gson.reflect.TypeToken
-keepclassmembers class * {
    @com.google.gson.annotations.SerializedName <fields>;
}
-keep class com.dexterous.flutterlocalnotifications.** { *; }

# SMS Autofill (plugin proguard rules are not wired via consumerProguardFiles)
-dontwarn com.google.android.gms.auth.api.credentials.Credential
-dontwarn com.google.android.gms.auth.api.credentials.CredentialsApi
-dontwarn com.google.android.gms.auth.api.credentials.HintRequest$Builder
-dontwarn com.google.android.gms.auth.api.credentials.HintRequest
-keep class com.jaumard.smsautofill.** { *; }

# PayU CheckoutPro SDK, GPay, PhonePe, UPI SDK & WebView OTP Assist
-dontwarn payu.**
-dontwarn com.payu.**
-dontwarn com.phonepe.**
-dontwarn com.google.android.apps.nbu.paisa.inapp.**
-dontwarn okhttp3.**
-dontwarn retrofit2.**
-dontwarn io.sentry.**
-dontwarn org.apache.http.**

-keep class payu.** { *; }
-keep class com.payu.** { *; }
-keep interface com.payu.** { *; }
-keep class com.google.android.apps.nbu.paisa.inapp.** { *; }
-keep class com.phonepe.intent.sdk.** { *; }

-keep public class payu.gpay.GPayResponseActivity { *; }
-keep public class * extends android.app.Activity {
    public <init>();
    public void *(android.view.View);
}

-keepclassmembers class * implements java.io.Serializable {
    private static final long serialVersionUID;
    private static transient android.io.ObjectStreamField[] serialPersistentFields;
    !static !transient <fields>;
    private void writeObject(java.io.ObjectOutputStream);
    private void readObject(java.io.ObjectInputStream);
    java.lang.Object writeReplace();
    java.lang.Object readResolve();
}

# Firebase ComponentDiscovery uses no-arg reflection on ComponentRegistrar implementations
-keepclassmembers class * implements com.google.firebase.components.ComponentRegistrar {
    <init>();
}

# Google Play Core / Deferred Components
-dontwarn com.google.android.play.core.**

