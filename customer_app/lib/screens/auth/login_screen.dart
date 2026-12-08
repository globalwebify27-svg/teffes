import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:sms_autofill/sms_autofill.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../providers/auth_provider.dart';
import '../../providers/location_provider.dart';
import '../../providers/cart_provider.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> with CodeAutoFill {
  final TextEditingController _phoneController = TextEditingController();

  // Unified 6-Digit OTP Controller & FocusNode for Native OS Autofill, SMS User Consent & Auto-Verification
  final TextEditingController _otpController = TextEditingController();
  final FocusNode _otpFocusNode = FocusNode();

  bool _isOtpSent = false;
  String? _verificationId;
  int? _resendToken;
  int _resendTimerSeconds = 30;
  Timer? _countdownTimer;

  static const String _superAdminPhone = '9279682955';

  Future<void> _callTeffes() async {
    final uri = Uri(scheme: 'tel', path: _superAdminPhone);
    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri);
      } else {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Opening dialer for +91 92796 82955...')),
        );
      }
    }
  }

  Future<void> _openWhatsApp() async {
    final uri = Uri.parse('https://wa.me/919279682955?text=Hello%20Teffes%2C%20I%20need%20assistance%20signing%20in%20to%20my%20account.');
    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      } else {
        await launchUrl(uri);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Please reach Teffes Support on WhatsApp at +91 92796 82955')),
        );
      }
    }
  }

  void _onOtpFocusChange() {
    if (mounted) setState(() {});
  }

  void _showOtpKeyboard() {
    if (!mounted) return;
    if (_otpFocusNode.hasFocus) {
      // If Android hid the keyboard (back button / switching to Messages) while FocusNode kept focus,
      // cycle focus + invoke TextInput.show so the keyboard opens on the very first tap.
      _otpFocusNode.unfocus();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _otpFocusNode.requestFocus();
        SystemChannels.textInput.invokeMethod('TextInput.show');
      });
    } else {
      _otpFocusNode.requestFocus();
      SystemChannels.textInput.invokeMethod('TextInput.show');
    }
  }

  @override
  void initState() {
    super.initState();
    _otpFocusNode.addListener(_onOtpFocusChange);
    listenForCode();
  }

  @override
  void codeUpdated() {
    debugPrint('[LoginScreen] SMS User Consent codeUpdated: $code');
    if (code != null && code!.isNotEmpty) {
      _fillOtp(code!);
    }
  }

  @override
  void dispose() {
    cancel();
    unregisterListener();
    _countdownTimer?.cancel();
    _phoneController.dispose();
    _otpController.dispose();
    _otpFocusNode.removeListener(_onOtpFocusChange);
    _otpFocusNode.dispose();
    super.dispose();
  }

  void _startResendTimer() {
    _resendTimerSeconds = 30;
    _countdownTimer?.cancel();
    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (_resendTimerSeconds <= 1) {
        timer.cancel();
        if (mounted) setState(() => _resendTimerSeconds = 0);
      } else {
        if (mounted) setState(() => _resendTimerSeconds--);
      }
    });
  }

  void _fillOtp(String code) {
    final clean = code.replaceAll(RegExp(r'\D'), '');
    if (clean.isNotEmpty) {
      final safeCode = clean.length > 6 ? clean.substring(0, 6) : clean;
      _otpController.text = safeCode;
      _otpController.selection = TextSelection.fromPosition(TextPosition(offset: safeCode.length));
      setState(() {});
      if (safeCode.length == 6) {
        _handleVerifyOtp();
      }
    }
  }

  void _clearOtpBoxes() {
    _otpController.clear();
    setState(() {});
  }

  String get _currentOtp => _otpController.text.trim();

  Future<void> _handleSendOtp({bool isResend = false}) async {
    final cleanPhone = _phoneController.text.replaceAll(RegExp(r'\D'), '');
    if (cleanPhone.length < 10) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please enter a valid 10-digit mobile number'),
          backgroundColor: AppColors.error,
        ),
      );
      return;
    }

    final auth = context.read<AuthProvider>();
    if (auth.isLoading) return;

    if (isResend) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Requesting new OTP code via SMS...'),
          duration: Duration(seconds: 2),
        ),
      );
    }

    await auth.sendFirebaseOtp(
      phone: cleanPhone,
      resendToken: isResend ? _resendToken : null,
      onCodeSent: (verificationId, resendToken) {
        if (!mounted) return;
        setState(() {
          _verificationId = verificationId;
          _resendToken = resendToken;
          _isOtpSent = true;
        });
        _clearOtpBoxes();
        _startResendTimer();
        listenForCode();
        WidgetsBinding.instance.addPostFrameCallback((_) {
          _otpFocusNode.requestFocus();
        });
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Row(
              children: [
                const Icon(Icons.mark_email_read_rounded, color: Colors.white, size: 20),
                const SizedBox(width: 8),
                Expanded(child: Text(isResend ? 'New 6-digit OTP code sent via SMS' : '6-digit verification code sent via SMS')),
              ],
            ),
            backgroundColor: AppColors.hygieneDark,
            duration: const Duration(seconds: 4),
          ),
        );
      },
      onFailed: (errorMessage) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(errorMessage),
            backgroundColor: AppColors.error,
          ),
        );
      },
      onAutoCompleted: (credential) async {
        if (!mounted) return;
        if (credential.smsCode != null && credential.smsCode!.isNotEmpty) {
          _fillOtp(credential.smsCode!);
        }
        final success = await auth.signInWithCredential(
          credential,
          phone: cleanPhone,
        );
        if (success && mounted) {
          _onLoginSuccess();
        }
      },
    );
  }

  Future<void> _handleVerifyOtp() async {
    final cleanOtp = _currentOtp;
    if (cleanOtp.length < 6) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please enter the complete 6-digit OTP code'),
          backgroundColor: AppColors.error,
        ),
      );
      return;
    }

    final auth = context.read<AuthProvider>();
    final cleanPhone = _phoneController.text.replaceAll(RegExp(r'\D'), '');

    bool success = false;
    if (_verificationId != null && _verificationId!.isNotEmpty) {
      success = await auth.verifyFirebaseOtp(
        verificationId: _verificationId!,
        smsCode: cleanOtp,
        phone: cleanPhone,
      );
    }

    if (!success) {
      if (!mounted) return;
      String friendlyError = auth.error ?? 'Provided OTP is wrong. Please enter the correct code.';
      if (friendlyError.contains('invalid-verification-code') ||
          friendlyError.contains('SMS/TOTP is invalid') ||
          friendlyError.contains('Firebase') ||
          friendlyError.contains('Failed to create customer session')) {
        friendlyError = 'Provided OTP is wrong. Please enter the correct code.';
      } else if (friendlyError.contains('session-expired')) {
        friendlyError = 'Verification code has expired. Please request a new code.';
      }

      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Row(
            children: [
              const Icon(Icons.error_outline_rounded, color: Colors.white, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  friendlyError,
                  style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                ),
              ),
            ],
          ),
          backgroundColor: AppColors.error,
          behavior: SnackBarBehavior.floating,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
          duration: const Duration(seconds: 4),
        ),
      );
      return;
    }

    if (!mounted) return;
    _onLoginSuccess();
  }

  Future<void> _onLoginSuccess() async {
    final auth = context.read<AuthProvider>();
    final location = context.read<LocationProvider>();
    final cart = context.read<CartProvider>();

    // Fetch and merge persistent cart from server
    cart.fetchCartFromServer();

    // Fetch saved addresses from server
    await location.fetchAddresses();

    if (location.savedAddresses.isNotEmpty) {
      final def = location.savedAddresses.firstWhere(
        (a) => a.isDefault,
        orElse: () => location.savedAddresses.first,
      );
      location.selectAddress(def);
    } else if (auth.user != null && auth.user!.addresses.isNotEmpty) {
      location.setSavedAddresses(auth.user!.addresses);
    } else {
      await location.detectGpsLocation(userTriggered: true);
    }

    if (!mounted) return;

    final userName = (auth.user?.name.isNotEmpty == true) ? auth.user!.name : 'Customer';
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('Welcome, $userName! Signed in successfully.'),
        backgroundColor: AppColors.hygieneDark,
      ),
    );

    Navigator.of(context).pop(true);
  }


  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final isLoading = auth.isLoading;

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 20, color: AppColors.textPrimary),
          onPressed: () => Navigator.of(context).pop(),
        ),
        title: const Text(
          'Customer Sign In',
          style: TextStyle(
            color: AppColors.textPrimary,
            fontSize: 17,
            fontWeight: FontWeight.w800,
          ),
        ),
        centerTitle: true,
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: EdgeInsets.fromLTRB(24, 16, 24, 16 + MediaQuery.of(context).viewPadding.bottom),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: 12),

              // Brand Hero Header matching website
              Center(
                child: Container(
                  width: 72,
                  height: 72,
                  decoration: BoxDecoration(
                    color: AppColors.primaryLight,
                    shape: BoxShape.circle,
                    border: Border.all(color: AppColors.primaryMaroon.withValues(alpha: 0.2), width: 1.5),
                  ),
                  child: const Center(
                    child: Icon(
                      Icons.restaurant_menu_rounded,
                      size: 36,
                      color: AppColors.primaryMaroon,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 16),

              Text(
                'Customer Login / Sign Up',
                style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                      fontWeight: FontWeight.w900,
                      color: AppColors.textPrimary,
                    ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 6),
              Text(
                _isOtpSent
                    ? 'Enter the 6-digit code sent via SMS to verify your account.'
                    : 'Enter your 10-digit mobile number to receive a secure login code.',
                style: const TextStyle(
                  color: AppColors.textMuted,
                  fontSize: 13,
                  height: 1.4,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 32),

              if (!_isOtpSent) ...[
                // Phone Input Field with Country Code Badge
                const Text(
                  'Mobile Number',
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
                const SizedBox(height: 8),

                Container(
                  decoration: BoxDecoration(
                    color: AppColors.surfaceInput,
                    borderRadius: AppDimensions.roundedMd,
                    border: Border.all(color: AppColors.borderHairline),
                  ),
                  child: Row(
                    children: [
                      // +91 Flag / Prefix Badge
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
                        decoration: const BoxDecoration(
                          border: Border(
                            right: BorderSide(color: AppColors.borderHairline),
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: const [
                            Text('🇮🇳', style: TextStyle(fontSize: 18)),
                            SizedBox(width: 6),
                            Text(
                              '+91',
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w800,
                                color: AppColors.textPrimary,
                              ),
                            ),
                          ],
                        ),
                      ),

                      // Phone Number Input
                      Expanded(
                        child: TextField(
                          controller: _phoneController,
                          keyboardType: TextInputType.phone,
                          maxLength: 10,
                          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 1.2,
                          ),
                          decoration: const InputDecoration(
                            hintText: '98765 43210',
                            hintStyle: TextStyle(
                              color: AppColors.textMuted,
                              letterSpacing: 0,
                              fontWeight: FontWeight.normal,
                            ),
                            counterText: '',
                            border: InputBorder.none,
                            enabledBorder: InputBorder.none,
                            focusedBorder: InputBorder.none,
                            contentPadding: EdgeInsets.symmetric(horizontal: 14),
                          ),
                          onChanged: (val) => setState(() {}),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 6),
                const Text(
                  'Enter your 10-digit mobile number to sign in',
                  style: TextStyle(fontSize: 11, color: AppColors.textMuted),
                ),
                const SizedBox(height: 24),

                // Submit Button
                ElevatedButton(
                  onPressed: (_phoneController.text.length < 10 || isLoading)
                      ? null
                      : _handleSendOtp,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primaryMaroon,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: AppColors.borderHairline,
                    disabledForegroundColor: AppColors.textMuted,
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    shape: RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                    elevation: 0,
                  ),
                  child: isLoading
                      ? const SizedBox(
                          height: 20,
                          width: 20,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: const [
                            Text(
                              'Login with OTP',
                              style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
                            ),
                            SizedBox(width: 8),
                            Icon(Icons.arrow_forward_rounded, size: 18),
                          ],
                        ),
                ),
              ] else ...[
                // OTP Step: Phone change row
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: AppColors.surfaceSubtle,
                    borderRadius: AppDimensions.roundedMd,
                    border: Border.all(color: AppColors.borderHairline),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Code sent to', style: TextStyle(fontSize: 11, color: AppColors.textMuted)),
                          const SizedBox(height: 2),
                          Text(
                            '+91 ${_phoneController.text.trim()}',
                            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800),
                          ),
                        ],
                      ),
                      TextButton(
                        onPressed: () => setState(() => _isOtpSent = false),
                        child: const Text('Change', style: TextStyle(color: AppColors.primaryMaroon, fontWeight: FontWeight.bold)),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 24),

                const Text(
                  'Enter 6-Digit OTP',
                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 12),

                // 6-Digit OTP Input with OS Autofill, Keyboard Suggestions & Clipboard Detection
                AutofillGroup(
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: _showOtpKeyboard,
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        // Real underlying input field hooked to Android/iOS SMS Autofill framework
                        Opacity(
                          opacity: 0.0,
                          child: SizedBox(
                            width: double.infinity,
                            height: 52,
                            child: TextField(
                              controller: _otpController,
                              focusNode: _otpFocusNode,
                              keyboardType: TextInputType.number,
                              autofillHints: const [AutofillHints.oneTimeCode],
                              maxLength: 6,
                              showCursor: false,
                              enableInteractiveSelection: false,
                              decoration: const InputDecoration(
                                counterText: '',
                                border: InputBorder.none,
                              ),
                              inputFormatters: [
                                FilteringTextInputFormatter.digitsOnly,
                                LengthLimitingTextInputFormatter(6),
                              ],
                              onTap: _showOtpKeyboard,
                              onChanged: (val) {
                                setState(() {});
                                if (val.length == 6) {
                                  _handleVerifyOtp();
                                }
                              },
                            ),
                          ),
                        ),

                        // Visual 6-Square Layout (IgnorePointer ensures taps always reach OTP input/keyboard handler)
                        IgnorePointer(
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                            children: List.generate(6, (index) {
                              final text = _otpController.text;
                              final char = index < text.length ? text[index] : '';
                              final isFocused = _otpFocusNode.hasFocus &&
                                  (index == text.length || (index == 5 && text.length == 6));
                              final hasValue = char.isNotEmpty;

                              return Container(
                                width: 44,
                                height: 52,
                                decoration: BoxDecoration(
                                  color: isFocused ? Colors.white : AppColors.surfaceInput,
                                  borderRadius: AppDimensions.roundedMd,
                                  border: Border.all(
                                    color: isFocused
                                        ? AppColors.primaryMaroon
                                        : (hasValue ? AppColors.textPrimary : AppColors.borderHairline),
                                    width: isFocused ? 2.0 : 1.2,
                                  ),
                                  boxShadow: isFocused
                                      ? [
                                          BoxShadow(
                                            color: AppColors.primaryMaroon.withValues(alpha: 0.15),
                                            blurRadius: 8,
                                            offset: const Offset(0, 2),
                                          ),
                                        ]
                                      : null,
                                ),
                                child: Center(
                                  child: Text(
                                    char,
                                    style: const TextStyle(
                                      fontSize: 20,
                                      fontWeight: FontWeight.w900,
                                      color: AppColors.textPrimary,
                                    ),
                                  ),
                                ),
                              );
                            }),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),

                // Test OTP Pill & Resend Action
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    if (_resendTimerSeconds > 0)
                      Text(
                        'Resend code in ${_resendTimerSeconds}s',
                        style: const TextStyle(fontSize: 12, color: AppColors.textMuted),
                      )
                    else
                      GestureDetector(
                        onTap: isLoading ? null : () => _handleSendOtp(isResend: true),
                        child: isLoading
                            ? Row(
                                mainAxisSize: MainAxisSize.min,
                                children: const [
                                  SizedBox(
                                    width: 12,
                                    height: 12,
                                    child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.primaryMaroon),
                                  ),
                                  SizedBox(width: 6),
                                  Text(
                                    'Resending...',
                                    style: TextStyle(
                                      color: AppColors.primaryMaroon,
                                      fontWeight: FontWeight.w800,
                                      fontSize: 12,
                                    ),
                                  ),
                                ],
                              )
                            : const Text(
                                'Resend OTP',
                                style: TextStyle(
                                  color: AppColors.primaryMaroon,
                                  fontWeight: FontWeight.w800,
                                  fontSize: 12,
                                ),
                              ),
                      ),
                  ],
                ),
                const SizedBox(height: 24),

                // Verify Button
                ElevatedButton(
                  onPressed: (_currentOtp.length < 6 || isLoading) ? null : _handleVerifyOtp,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primaryMaroon,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: AppColors.borderHairline,
                    disabledForegroundColor: AppColors.textMuted,
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    shape: RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                    elevation: 0,
                  ),
                  child: isLoading
                      ? const SizedBox(
                          height: 20,
                          width: 20,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: const [
                            Text(
                              'Verify & Proceed',
                              style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
                            ),
                            SizedBox(width: 8),
                            Icon(Icons.check_circle_outline_rounded, size: 18),
                          ],
                        ),
                ),
                const SizedBox(height: 10),
                const Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: EdgeInsets.only(top: 1.5),
                      child: Icon(
                        Icons.info_outline_rounded,
                        size: 14,
                        color: AppColors.deliveryAmber,
                      ),
                    ),
                    SizedBox(width: 5),
                    Flexible(
                      child: Text(
                        'Did not get OTP? Open Messages app and check the Spam folder.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: AppColors.deliveryAmber,
                          height: 1.35,
                        ),
                      ),
                    ),
                  ],
                ),
              ],

              const SizedBox(height: 24),

              // Super Admin Customer Support: Call Teffes & WhatsApp Us
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: AppDimensions.roundedMd,
                  border: Border.all(color: AppColors.borderHairline),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: 0.04),
                      blurRadius: 8,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: const [
                          Text(
                            'Need Help Signing In?',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: AppColors.textPrimary,
                            ),
                          ),
                          SizedBox(height: 2),
                          Text(
                            'Teffes Support Desk',
                            style: TextStyle(fontSize: 11, color: AppColors.textMuted),
                          ),
                        ],
                      ),
                    ),
                    OutlinedButton.icon(
                      onPressed: _callTeffes,
                      icon: const Icon(Icons.phone_in_talk_rounded, size: 13, color: AppColors.primaryMaroon),
                      label: const Text(
                        'Call Teffes',
                        style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: AppColors.primaryMaroon),
                      ),
                      style: OutlinedButton.styleFrom(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        side: const BorderSide(color: AppColors.primaryMaroon),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    ElevatedButton.icon(
                      onPressed: _openWhatsApp,
                      icon: const Icon(Icons.chat_rounded, size: 13, color: Colors.white),
                      label: const Text(
                        'WhatsApp us',
                        style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.white),
                      ),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFF25D366),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                        elevation: 0,
                      ),
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 20),

              // Trust Badges Grid
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: AppColors.surfaceSubtle,
                  borderRadius: AppDimensions.roundedLg,
                  border: Border.all(color: AppColors.borderHairline),
                ),
                child: Column(
                  children: [
                    _buildTrustRow(
                      icon: Icons.verified_user_rounded,
                      iconColor: AppColors.hygieneDark,
                      title: '100% Antibiotic & Chemical Free',
                      subtitle: 'Direct farm sourced, hygienically handled.',
                    ),
                    const Divider(height: 20, color: AppColors.borderHairline),
                    _buildTrustRow(
                      icon: Icons.kitchen_rounded,
                      iconColor: AppColors.hygieneDark,
                      title: 'Zero Cold Storage Guarantee',
                      subtitle: 'Cut strictly after your order is confirmed.',
                    ),
                    const Divider(height: 20, color: AppColors.borderHairline),
                    _buildTrustRow(
                      icon: Icons.electric_moped_rounded,
                      iconColor: AppColors.deliveryAmber,
                      title: '90-Min Doorstep Express Delivery',
                      subtitle: 'Temperature monitored delivery across Ranchi.',
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 24),

              // Terms Footer Note
              const Center(
                child: Text(
                  'By proceeding, you agree to Teffe\'s Terms of Service & Privacy Policy',
                  style: TextStyle(
                    fontSize: 11,
                    color: AppColors.textMuted,
                    height: 1.4,
                  ),
                  textAlign: TextAlign.center,
                ),
              ),
              const SizedBox(height: 16),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildTrustRow({
    required IconData icon,
    required Color iconColor,
    required String title,
    required String subtitle,
  }) {
    return Row(
      children: [
        Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(
            color: iconColor.withValues(alpha: 0.1),
            shape: BoxShape.circle,
          ),
          child: Center(
            child: Icon(icon, color: iconColor, size: 20),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: AppColors.textPrimary,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                subtitle,
                style: const TextStyle(
                  fontSize: 11,
                  color: AppColors.textMuted,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
