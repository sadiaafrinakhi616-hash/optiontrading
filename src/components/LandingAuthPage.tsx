import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  KeyRound,
  MailCheck,
  Menu,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  COUNTRIES,
  validateLoginInput,
  validateSignupInput,
  type SavedAccountEntry,
} from '../shared/auth';
import {
  isValidOtpCodeFormat,
  normalizeOtpInput,
  type LoginSubmitResult,
  type OtpChallengePrompt,
} from '../shared/emailAlerts';
import {
  LANGUAGE_OPTIONS,
  type PlatformLanguage,
} from '../utils/platformSettings';
import { Logo } from './Logo';
import { ThreeTradingChartBackground } from './ThreeTradingChartBackground';
import type { AuthMode } from './AuthView';

type InfoModalTopic = 'about' | 'faq' | 'blog' | 'forgot' | null;

interface LandingAuthPageProps {
  initialMode?: AuthMode;
  language: PlatformLanguage;
  savedAccounts: SavedAccountEntry[];
  onChangeLanguage: (language: PlatformLanguage) => void;
  onEnterDemo: () => void;
  onLogin: (
    email: string,
    password: string,
    rememberMe: boolean
  ) => Promise<LoginSubmitResult>;
  onVerifyLoginOtp: (challengeToken: string, otpCode: string) => Promise<void>;
  onResendLoginOtp: (challengeToken: string) => Promise<OtpChallengePrompt>;
  onGoogleLogin: (rememberMe: boolean) => Promise<void>;
  onRemoveSavedAccount: (userId: string) => void;
  onSignup: (params: {
    fullName: string;
    email: string;
    password: string;
    confirmPassword: string;
    country: string;
    rememberMe: boolean;
  }) => Promise<void>;
  onRequestPasswordReset?: (email: string) => Promise<OtpChallengePrompt>;
  onVerifyPasswordReset?: (params: {
    challengeToken: string;
    otpCode: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{ email: string; message: string }>;
  onOpenAffiliate?: () => void;
}

const LANDING_COPY: Record<
  PlatformLanguage,
  {
    demoAccount: string;
    aboutUs: string;
    faq: string;
    blog: string;
    logIn: string;
    signUp: string;
    signInTitle: string;
    registerTitle: string;
    loginTab: string;
    registrationTab: string;
    emailLabel: string;
    passwordLabel: string;
    fullNameLabel: string;
    countryLabel: string;
    confirmPasswordLabel: string;
    rememberMe: string;
    forgotPassword: string;
    signInCta: string;
    registerCta: string;
    signInVia: string;
  }
> = {
  en: {
    demoAccount: 'Demo account',
    aboutUs: 'About us',
    faq: 'FAQ',
    blog: 'Blog',
    logIn: 'Log in',
    signUp: 'Sign up',
    signInTitle: 'Sign In To Your Account',
    registerTitle: 'Create Your Account',
    loginTab: 'Login',
    registrationTab: 'Registration',
    emailLabel: 'Email',
    passwordLabel: 'Password',
    fullNameLabel: 'Full Name',
    countryLabel: 'Country',
    confirmPasswordLabel: 'Confirm Password',
    rememberMe: 'Remember me',
    forgotPassword: 'Forgot your password?',
    signInCta: 'Sign in',
    registerCta: 'Registration',
    signInVia: 'Sign in via',
  },
  bn: {
    demoAccount: 'ডেমো অ্যাকাউন্ট',
    aboutUs: 'আমাদের সম্পর্কে',
    faq: 'প্রশ্নোত্তর',
    blog: 'ব্লগ',
    logIn: 'লগ ইন',
    signUp: 'সাইন আপ',
    signInTitle: 'আপনার অ্যাকাউন্টে সাইন ইন করুন',
    registerTitle: 'নতুন ট্রেডিং অ্যাকাউন্ট খুলুন',
    loginTab: 'লগইন',
    registrationTab: 'রেজিস্ট্রেশন',
    emailLabel: 'ইমেইল',
    passwordLabel: 'পাসওয়ার্ড',
    fullNameLabel: 'পুরো নাম',
    countryLabel: 'দেশ',
    confirmPasswordLabel: 'পাসওয়ার্ড নিশ্চিত করুন',
    rememberMe: 'মনে রাখুন',
    forgotPassword: 'পাসওয়ার্ড ভুলে গেছেন?',
    signInCta: 'সাইন ইন',
    registerCta: 'রেজিস্ট্রেশন',
    signInVia: 'অথবা সাইন ইন করুন',
  },
  es: {
    demoAccount: 'Cuenta demo',
    aboutUs: 'Sobre nosotros',
    faq: 'Preguntas',
    blog: 'Blog',
    logIn: 'Iniciar sesión',
    signUp: 'Registrarse',
    signInTitle: 'Inicia Sesión En Tu Cuenta',
    registerTitle: 'Crea Tu Cuenta',
    loginTab: 'Acceso',
    registrationTab: 'Registro',
    emailLabel: 'Correo electrónico',
    passwordLabel: 'Contraseña',
    fullNameLabel: 'Nombre completo',
    countryLabel: 'País',
    confirmPasswordLabel: 'Confirmar contraseña',
    rememberMe: 'Recuérdame',
    forgotPassword: '¿Olvidaste tu contraseña?',
    signInCta: 'Iniciar sesión',
    registerCta: 'Registrarse',
    signInVia: 'Iniciar sesión con',
  },
  hi: {
    demoAccount: 'डेमो अकाउंट',
    aboutUs: 'हमारे बारे में',
    faq: 'सवाल-जवाब',
    blog: 'ब्लॉग',
    logIn: 'लॉग इन',
    signUp: 'साइन अप',
    signInTitle: 'अपने अकाउंट में साइन इन करें',
    registerTitle: 'अपना ट्रेडिंग अकाउंट बनाएं',
    loginTab: 'लॉगिन',
    registrationTab: 'रजिस्ट्रेशन',
    emailLabel: 'ईमेल',
    passwordLabel: 'पासवर्ड',
    fullNameLabel: 'पूरा नाम',
    countryLabel: 'देश',
    confirmPasswordLabel: 'पासवर्ड की पुष्टि करें',
    rememberMe: 'मुझे याद रखें',
    forgotPassword: 'पासवर्ड भूल गए?',
    signInCta: 'साइन इन',
    registerCta: 'रजिस्ट्रेशन',
    signInVia: 'इसके जरिए साइन इन करें',
  },
  pt: {
    demoAccount: 'Conta demo',
    aboutUs: 'Sobre nós',
    faq: 'Perguntas',
    blog: 'Blog',
    logIn: 'Entrar',
    signUp: 'Cadastrar',
    signInTitle: 'Entre Na Sua Conta',
    registerTitle: 'Crie Sua Conta',
    loginTab: 'Login',
    registrationTab: 'Cadastro',
    emailLabel: 'E-mail',
    passwordLabel: 'Senha',
    fullNameLabel: 'Nome completo',
    countryLabel: 'País',
    confirmPasswordLabel: 'Confirmar senha',
    rememberMe: 'Lembrar-me',
    forgotPassword: 'Esqueceu sua senha?',
    signInCta: 'Entrar',
    registerCta: 'Cadastrar',
    signInVia: 'Entrar via',
  },
};

export const LandingAuthPage: React.FC<LandingAuthPageProps> = ({
  initialMode = 'login',
  language,
  savedAccounts,
  onChangeLanguage,
  onEnterDemo,
  onLogin,
  onVerifyLoginOtp,
  onResendLoginOtp,
  onGoogleLogin,
  onRemoveSavedAccount,
  onSignup,
  onRequestPasswordReset,
  onVerifyPasswordReset,
  onOpenAffiliate,
}) => {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState('Bangladesh');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  const [otpPrompt, setOtpPrompt] = useState<OtpChallengePrompt | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendingOtp, setResendingOtp] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateEmailHint, setDuplicateEmailHint] = useState(false);

  const [infoModal, setInfoModal] = useState<InfoModalTopic>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotPrompt, setForgotPrompt] = useState<OtpChallengePrompt | null>(null);
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotDoneMessage, setForgotDoneMessage] = useState<string | null>(null);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const otpInputRef = useRef<HTMLInputElement>(null);
  const langMenuRef = useRef<HTMLDivElement>(null);

  const copy = LANDING_COPY[language] ?? LANDING_COPY.en;

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (otpPrompt) {
      setTimeout(() => otpInputRef.current?.focus(), 0);
    }
  }, [otpPrompt]);

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(event.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleSwitchMode = (next: AuthMode) => {
    setMode(next);
    setOtpPrompt(null);
    setOtpCode('');
    setResendCooldown(0);
    setError(null);
    setDuplicateEmailHint(false);
    setMobileNavOpen(false);
  };

  const handleSelectSavedGmail = (entry: SavedAccountEntry) => {
    setMode('login');
    setOtpPrompt(null);
    setOtpCode('');
    setEmail(entry.email);
    setError(null);
    setDuplicateEmailHint(false);
    setTimeout(() => passwordInputRef.current?.focus(), 0);
  };

  const handleResendOtp = async () => {
    if (!otpPrompt || resendCooldown > 0 || resendingOtp) return;
    setError(null);
    setResendingOtp(true);
    try {
      const nextPrompt = await onResendLoginOtp(otpPrompt.challengeToken);
      setOtpPrompt(nextPrompt);
      setOtpCode('');
      setResendCooldown(nextPrompt.resendCooldownSeconds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend OTP code.');
    } finally {
      setResendingOtp(false);
    }
  };

  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpPrompt) return;
    setError(null);
    if (!isValidOtpCodeFormat(otpCode)) {
      setError('Enter the 6-digit OTP code sent to your Gmail.');
      return;
    }
    setSubmitting(true);
    try {
      await onVerifyLoginOtp(otpPrompt.challengeToken, normalizeOtpInput(otpCode));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDuplicateEmailHint(false);

    if (mode === 'login') {
      const check = validateLoginInput({ email, password });
      if (!check.valid) {
        setError(check.error);
        return;
      }
      setSubmitting(true);
      try {
        const result = await onLogin(email, password, rememberMe);
        if (result.otpRequired) {
          setOtpPrompt(result.prompt);
          setOtpCode('');
          setResendCooldown(result.prompt.resendCooldownSeconds);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to sign in.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const check = validateSignupInput({
      fullName,
      email,
      password,
      confirmPassword,
      country,
    });
    if (!check.valid) {
      setError(check.error);
      return;
    }

    setSubmitting(true);
    try {
      await onSignup({ fullName, email, password, confirmPassword, country, rememberMe });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create account.';
      setError(msg);
      const lower = msg.toLowerCase();
      if (lower.includes('already') || lower.includes('exists') || lower.includes('registered')) {
        setDuplicateEmailHint(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    setError(null);
    setGoogleSubmitting(true);
    try {
      await onGoogleLogin(rememberMe);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed. Please try email login.');
    } finally {
      setGoogleSubmitting(false);
    }
  };

  return (
    <div
      data-testid="landing-auth-page"
      className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[#04060b] text-white flex flex-col"
    >
      {/* Live 3D Option Trading Chart Background */}
      <ThreeTradingChartBackground />

      {/* Crisp obsidian vignette keeping the colorful 3D candlesticks & ribbons glowing around the card */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1]"
        style={{
          background:
            'radial-gradient(circle at 50% 44%, rgba(4, 6, 11, 0.08) 0%, rgba(4, 6, 11, 0.34) 62%, rgba(2, 3, 7, 0.72) 100%)',
        }}
      />

      {/* Top Navigation Bar - Obsidian Black 3D */}
      <header className="relative z-20 w-full border-b border-white/[0.08] bg-[#060910]/90 shadow-[0_12px_32px_rgba(0,0,0,0.85)]">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-3">
          {/* Left: Option Trading Logo */}
          <button
            type="button"
            onClick={() => handleSwitchMode('login')}
            className="flex items-center cursor-pointer focus:outline-none"
            aria-label="Option Trading Home"
          >
            <Logo />
          </button>

          {/* Center Nav Links (Desktop) */}
          <nav
            aria-label="Broker Navigation"
            className="hidden lg:flex items-center gap-7 xl:gap-9 text-[13.5px] font-semibold text-slate-200"
          >
            <button
              type="button"
              data-testid="landing-nav-demo"
              onClick={onEnterDemo}
              className="hover:text-[#00e676] transition-colors cursor-pointer whitespace-nowrap"
            >
              {copy.demoAccount}
            </button>
            <button
              type="button"
              data-testid="landing-nav-about"
              onClick={() => setInfoModal('about')}
              className="hover:text-[#38bdf8] transition-colors cursor-pointer whitespace-nowrap"
            >
              {copy.aboutUs}
            </button>
            <button
              type="button"
              data-testid="landing-nav-faq"
              onClick={() => setInfoModal('faq')}
              className="hover:text-[#38bdf8] transition-colors cursor-pointer whitespace-nowrap"
            >
              {copy.faq}
            </button>
            <button
              type="button"
              data-testid="landing-nav-blog"
              onClick={() => setInfoModal('blog')}
              className="hover:text-[#38bdf8] transition-colors cursor-pointer whitespace-nowrap"
            >
              {copy.blog}
            </button>
          </nav>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {onOpenAffiliate && (
              <button
                type="button"
                data-testid="landing-nav-affiliate"
                onClick={onOpenAffiliate}
                className="hidden sm:inline-flex items-center justify-center h-9 px-3.5 rounded-lg bg-gradient-to-b from-[#0b1f16] to-[#06110c] hover:from-[#102d1f] hover:to-[#081710] border border-[#00e676]/45 hover:border-[#00e676] text-[13px] font-semibold text-[#00e676] hover:text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_4px_12px_rgba(0,0,0,0.65)] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                Become a Partner
              </button>
            )}

            <button
              type="button"
              data-testid="landing-header-login"
              onClick={() => {
                handleSwitchMode('login');
                setTimeout(() => emailInputRef.current?.focus(), 0);
              }}
              className="hidden sm:inline-flex items-center justify-center h-9 px-4 rounded-lg btn-3d-black text-[13px] font-semibold text-white transition-all cursor-pointer whitespace-nowrap"
            >
              {copy.logIn}
            </button>

            <button
              type="button"
              data-testid="landing-header-signup"
              onClick={() => handleSwitchMode('signup')}
              className="inline-flex items-center justify-center h-9 px-3.5 sm:px-4 rounded-lg bg-gradient-to-b from-[#00e676] to-[#00b84a] hover:brightness-110 text-[#031409] text-[13px] font-extrabold transition-all cursor-pointer whitespace-nowrap shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_6px_18px_rgba(0,200,83,0.35)]"
            >
              {copy.signUp}
            </button>

            {/* Language Selector */}
            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                data-testid="landing-lang-btn"
                onClick={() => setLangMenuOpen((prev) => !prev)}
                aria-expanded={langMenuOpen}
                aria-label="Select Language"
                className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-lg btn-3d-black text-xs font-bold uppercase text-slate-200 transition-all cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5 text-[#38bdf8]" aria-hidden="true" />
                <span>{language.toUpperCase()}</span>
                <ChevronDown className="w-3 h-3 text-slate-400" aria-hidden="true" />
              </button>

              {langMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-44 rounded-xl card-3d-black py-1 z-40"
                >
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onChangeLanguage(opt.value);
                        setLangMenuOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between hover:bg-white/[0.06] cursor-pointer ${
                        opt.value === language ? 'text-[#00e676] font-bold' : 'text-slate-200'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {opt.value === language && <Check className="w-3.5 h-3.5" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Mobile Nav Hamburger */}
            <button
              type="button"
              data-testid="landing-mobile-menu-btn"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileNavOpen}
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg btn-3d-black text-slate-200 cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-white/[0.08] bg-[#070a10] px-4 py-3 flex flex-col gap-1.5">
            {onOpenAffiliate && (
              <button
                type="button"
                data-testid="landing-mobile-affiliate"
                onClick={() => {
                  setMobileNavOpen(false);
                  onOpenAffiliate();
                }}
                className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-[#00e676] hover:bg-white/[0.06] cursor-pointer"
              >
                Become a Partner
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                onEnterDemo();
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-white hover:bg-white/[0.06] cursor-pointer"
            >
              {copy.demoAccount}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setInfoModal('about');
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-slate-200 hover:bg-white/[0.06] cursor-pointer"
            >
              {copy.aboutUs}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setInfoModal('faq');
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-slate-200 hover:bg-white/[0.06] cursor-pointer"
            >
              {copy.faq}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setInfoModal('blog');
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-slate-200 hover:bg-white/[0.06] cursor-pointer"
            >
              {copy.blog}
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('login')}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-[#38bdf8] hover:bg-white/[0.06] cursor-pointer"
            >
              {copy.logIn}
            </button>
          </div>
        )}
      </header>

      {/* Main Centered Hero + Obsidian Black 3D Auth Card */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-[454px] flex flex-col items-center">
          {/* Hero Heading */}
          <h1
            data-testid="landing-hero-heading"
            className="text-[27px] sm:text-[34px] font-extrabold tracking-tight text-center mb-6 sm:mb-7 bg-gradient-to-r from-white via-slate-100 to-cyan-200 bg-clip-text text-transparent drop-shadow-[0_4px_24px_rgba(0,0,0,0.9)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {otpPrompt
              ? 'Verify Your Gmail OTP'
              : mode === 'login'
                ? copy.signInTitle
                : copy.registerTitle}
          </h1>

          {/* Obsidian Black 3D Elevated Card with Option Trading Spectrum Top Bevel */}
          <div className="relative w-full overflow-hidden rounded-2xl bg-gradient-to-b from-[#111723] via-[#090d14] to-[#05070b] border border-white/[0.11] px-5 py-6 sm:px-8 sm:py-7 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_28px_80px_rgba(0,0,0,0.92)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00e676] via-[#38bdf8] to-[#f59e0b]"
            />

            {otpPrompt ? (
              <form
                onSubmit={(e) => void handleVerifyOtpSubmit(e)}
                data-testid="landing-otp-form"
                className="flex flex-col gap-5"
              >
                <div className="flex flex-col gap-2">
                  {otpPrompt.deliveryMode === 'SENT' ? (
                    <>
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00e676]">
                        <MailCheck className="w-4 h-4 shrink-0" />
                        <span>Gmail Security Verification</span>
                      </div>
                      <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">
                        We sent a 6-digit verification code to {otpPrompt.maskedEmail}. Enter it below to access your Option Trading account.
                      </p>
                    </>
                  ) : otpPrompt.deliveryMode === 'PREVIEW_ONLY' ? (
                    <div
                      data-testid="otp-delivery-warning"
                      className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 flex flex-col gap-1"
                    >
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>Email Delivery Not Configured on This Host</span>
                      </div>
                      <p className="text-xs text-amber-100/90 leading-relaxed">
                        No OTP email was sent to {otpPrompt.maskedEmail} because email credentials are not set on this server. Add{' '}
                        <span className="font-mono text-white">GMAIL_USER</span> &amp;{' '}
                        <span className="font-mono text-white">GMAIL_APP_PASSWORD</span> (or{' '}
                        <span className="font-mono text-white">RESEND_API_KEY</span>) and{' '}
                        <span className="font-mono text-white">SESSION_SECRET</span> in your host&apos;s Environment Variables and redeploy, or go back and use Google Sign-In.
                      </p>
                    </div>
                  ) : (
                    <div
                      data-testid="otp-delivery-error"
                      className="rounded-xl border border-[#ff2e54]/40 bg-[#ff2e54]/10 px-3.5 py-2.5 flex flex-col gap-1"
                    >
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#ff6b81]">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>Email Delivery Failed</span>
                      </div>
                      <p className="text-xs text-rose-100/90 leading-relaxed">
                        Could not deliver OTP to {otpPrompt.maskedEmail}:{' '}
                        {otpPrompt.emailError ?? 'Check SMTP or Resend credentials and redeploy.'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Recessed 3D OTP Field */}
                <div className="relative">
                  <label
                    htmlFor="landing-otp-code"
                    className="absolute -top-2.5 left-3 px-1.5 rounded bg-[#0c1018] border border-white/[0.08] text-[11px] font-semibold text-slate-300 z-10"
                  >
                    6-Digit OTP Code
                  </label>
                  <div className="relative flex items-center">
                    <KeyRound
                      className="w-4 h-4 text-[#38bdf8] absolute left-3.5"
                      aria-hidden="true"
                    />
                    <input
                      ref={otpInputRef}
                      id="landing-otp-code"
                      data-testid="landing-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(normalizeOtpInput(e.target.value))}
                      placeholder="000000"
                      className="w-full h-12 well-3d-black focus:border-[#00e676] rounded-xl pl-10 pr-4 text-lg font-mono tracking-[0.35em] text-white placeholder:text-slate-600 focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    data-testid="landing-auth-error"
                    className="text-xs text-[#ff6b81] bg-[#ff2e54]/10 border border-[#ff2e54]/35 rounded-xl px-3 py-2.5"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  data-testid="landing-verify-otp-btn"
                  className="w-full h-12 rounded-xl bg-gradient-to-r from-[#00c853] via-[#00e676] to-[#10b981] hover:brightness-110 disabled:opacity-60 text-[#031409] font-extrabold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_10px_24px_rgba(0,200,83,0.35)]"
                >
                  <span>{submitting ? 'Verifying...' : 'Verify OTP & Sign in'}</span>
                  <span className="w-5 h-5 rounded-full bg-[#031409]/15 flex items-center justify-center">
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </button>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOtpPrompt(null);
                      setOtpCode('');
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Login</span>
                  </button>

                  <button
                    type="button"
                    disabled={resendCooldown > 0 || resendingOtp}
                    onClick={() => void handleResendOtp()}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#38bdf8] disabled:text-slate-500 hover:underline cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${resendingOtp ? 'animate-spin' : ''}`} />
                    <span>
                      {resendingOtp
                        ? 'Sending...'
                        : resendCooldown > 0
                          ? `Resend in ${resendCooldown}s`
                          : 'Resend OTP'}
                    </span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-col gap-5">
                {/* Centered 3D Segmented Switcher (Login | Registration) */}
                <div className="flex justify-center">
                  <div
                    role="tablist"
                    aria-label="Account Action"
                    className="inline-grid grid-cols-2 p-1 rounded-xl well-3d-black"
                  >
                    <button
                      type="button"
                      role="tab"
                      data-testid="landing-tab-login"
                      aria-selected={mode === 'login'}
                      onClick={() => handleSwitchMode('login')}
                      className={`px-5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        mode === 'login'
                          ? 'bg-gradient-to-b from-[#0ea5e9] to-[#0284c7] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_4px_14px_rgba(14,165,233,0.35)]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {copy.loginTab}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      data-testid="landing-tab-signup"
                      aria-selected={mode === 'signup'}
                      onClick={() => handleSwitchMode('signup')}
                      className={`px-5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        mode === 'signup'
                          ? 'bg-gradient-to-b from-[#00e676] to-[#00b84a] text-[#031409] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_14px_rgba(0,200,83,0.35)]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {copy.registrationTab}
                    </button>
                  </div>
                </div>

                {/* Previously Remembered Gmail Quick-Pick */}
                {mode === 'login' && savedAccounts.length > 0 && (
                  <div className="rounded-xl well-3d-black p-2.5 flex flex-col gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 px-1">
                      <UserCheck className="w-3.5 h-3.5 text-[#00e676]" aria-hidden="true" />
                      <span>Saved Accounts</span>
                    </div>
                    {savedAccounts.slice(0, 2).map((saved) => (
                      <div
                        key={saved.userId}
                        className="flex items-center justify-between gap-2 rounded-lg btn-3d-black px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectSavedGmail(saved)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="text-xs font-bold text-white truncate">
                            {saved.fullName}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{saved.email}</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveSavedAccount(saved.userId)}
                          aria-label={`Remove ${saved.email}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-[#ff4d6d] hover:bg-white/[0.06] cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
                  {mode === 'signup' && (
                    <>
                      <div className="relative">
                        <label
                          htmlFor="landing-fullname"
                          className="absolute -top-2.5 left-3 px-1.5 rounded bg-[#0c1018] border border-white/[0.08] text-[11px] font-semibold text-slate-300 z-10"
                        >
                          {copy.fullNameLabel}
                        </label>
                        <input
                          id="landing-fullname"
                          name="name"
                          type="text"
                          autoComplete="name"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Enter your full name"
                          className="w-full h-12 well-3d-black focus:border-[#00e676] rounded-xl px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none transition-colors"
                        />
                      </div>

                      <div className="relative">
                        <label
                          htmlFor="landing-country"
                          className="absolute -top-2.5 left-3 px-1.5 rounded bg-[#0c1018] border border-white/[0.08] text-[11px] font-semibold text-slate-300 z-10"
                        >
                          {copy.countryLabel}
                        </label>
                        <select
                          id="landing-country"
                          name="country"
                          value={country}
                          onChange={(e) => setCountry(e.target.value)}
                          className="w-full h-12 well-3d-black bg-[#06080d] focus:border-[#00e676] rounded-xl px-3.5 text-sm text-white focus:outline-none transition-colors"
                        >
                          {COUNTRIES.map((c) => (
                            <option key={c} value={c} className="bg-[#090d14] text-white">
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}

                  {/* Recessed 3D Email Input */}
                  <div className="relative">
                    <label
                      htmlFor="landing-email"
                      className="absolute -top-2.5 left-3 px-1.5 rounded bg-[#0c1018] border border-white/[0.08] text-[11px] font-semibold text-slate-300 z-10"
                    >
                      {copy.emailLabel}
                    </label>
                    <input
                      ref={emailInputRef}
                      id="landing-email"
                      data-testid="landing-email-input"
                      name="email"
                      type="email"
                      inputMode="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      autoComplete={mode === 'login' ? 'username' : 'email'}
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="yourname@gmail.com"
                      className={`w-full h-12 well-3d-black rounded-xl px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none transition-colors ${
                        mode === 'signup' ? 'focus:border-[#00e676]' : 'focus:border-[#38bdf8]'
                      }`}
                    />
                  </div>

                  {/* Recessed 3D Password Input */}
                  <div className="relative">
                    <label
                      htmlFor="landing-password"
                      className="absolute -top-2.5 left-3 px-1.5 rounded bg-[#0c1018] border border-white/[0.08] text-[11px] font-semibold text-slate-300 z-10"
                    >
                      {copy.passwordLabel}
                    </label>
                    <div className="relative flex items-center">
                      <input
                        ref={passwordInputRef}
                        id="landing-password"
                        data-testid="landing-password-input"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'signup' ? 'Minimum 8 characters' : '••••••••••••'}
                        className={`w-full h-12 well-3d-black rounded-xl pl-3.5 pr-11 text-sm text-white placeholder:text-slate-500 focus:outline-none transition-colors ${
                          mode === 'signup' ? 'focus:border-[#00e676]' : 'focus:border-[#38bdf8]'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {mode === 'signup' && (
                    <div className="relative">
                      <label
                        htmlFor="landing-confirm-password"
                        className="absolute -top-2.5 left-3 px-1.5 rounded bg-[#0c1018] border border-white/[0.08] text-[11px] font-semibold text-slate-300 z-10"
                      >
                        {copy.confirmPasswordLabel}
                      </label>
                      <input
                        id="landing-confirm-password"
                        name="confirmPassword"
                        type={showPassword ? 'text' : 'password'}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        autoComplete="new-password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full h-12 well-3d-black focus:border-[#00e676] rounded-xl px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none transition-colors"
                      />
                    </div>
                  )}

                  {/* Remember me + Forgot your password? */}
                  <div className="flex items-center justify-between gap-2 text-xs pt-0.5">
                    <label
                      htmlFor="landing-remember-me"
                      className="inline-flex items-center gap-2 text-slate-200 cursor-pointer select-none"
                    >
                      <input
                        id="landing-remember-me"
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className={`w-4 h-4 rounded border-white/25 bg-[#06080d] cursor-pointer ${
                          mode === 'signup' ? 'accent-[#00e676]' : 'accent-[#0ea5e9]'
                        }`}
                      />
                      <span>{copy.rememberMe}</span>
                    </label>

                    {mode === 'login' && (
                      <button
                        type="button"
                        data-testid="landing-forgot-password-btn"
                        onClick={() => {
                          setForgotEmail(email);
                          setForgotSent(false);
                          setForgotPrompt(null);
                          setForgotOtp('');
                          setForgotNewPassword('');
                          setForgotConfirmPassword('');
                          setForgotError(null);
                          setForgotDoneMessage(null);
                          setInfoModal('forgot');
                        }}
                        className="text-[#38bdf8] hover:text-[#7dd3fc] font-semibold hover:underline cursor-pointer"
                      >
                        {copy.forgotPassword}
                      </button>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      data-testid="landing-auth-error"
                      className="text-xs text-[#ff6b81] bg-[#ff2e54]/10 border border-[#ff2e54]/35 rounded-xl px-3 py-2.5 flex flex-col gap-1.5"
                    >
                      <span>{error}</span>
                      {duplicateEmailHint && (
                        <button
                          type="button"
                          onClick={() => {
                            handleSwitchMode('login');
                            setTimeout(() => passwordInputRef.current?.focus(), 0);
                          }}
                          className="self-start text-[11px] font-bold text-[#38bdf8] hover:underline cursor-pointer"
                        >
                          Switch to Login with {email} →
                        </button>
                      )}
                    </div>
                  )}

                  {/* Tactile 3D Option Trading CTA Button */}
                  <button
                    type="submit"
                    disabled={submitting}
                    data-testid="landing-submit-btn"
                    className={`w-full h-12 rounded-xl disabled:opacity-60 text-sm flex items-center justify-center gap-2.5 transition-all cursor-pointer mt-1 ${
                      mode === 'login'
                        ? 'bg-gradient-to-r from-[#0ea5e9] via-[#06b6d4] to-[#00c853] hover:brightness-110 text-white font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.38),0_10px_28px_rgba(14,165,233,0.36)]'
                        : 'bg-gradient-to-r from-[#00c853] via-[#00e676] to-[#10b981] hover:brightness-110 text-[#031409] font-extrabold shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_10px_28px_rgba(0,200,83,0.38)]'
                    }`}
                  >
                    <span>
                      {submitting
                        ? mode === 'login'
                          ? 'Sending OTP...'
                          : 'Creating account...'
                        : mode === 'login'
                          ? copy.signInCta
                          : copy.registerCta}
                    </span>
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center ${
                        mode === 'login' ? 'bg-white/20' : 'bg-[#031409]/15'
                      }`}
                    >
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                  </button>
                </form>

                {/* "Sign in via" Divider */}
                <div className="flex items-center gap-3 pt-1">
                  <div className="h-px flex-1 bg-white/[0.08]" />
                  <span className="text-xs text-slate-400 font-medium">{copy.signInVia}</span>
                  <div className="h-px flex-1 bg-white/[0.08]" />
                </div>

                {/* Black 3D Google Sign-In Button */}
                <div className="flex justify-center">
                  <button
                    type="button"
                    data-testid="landing-google-btn"
                    disabled={googleSubmitting}
                    onClick={() => void handleGoogleClick()}
                    aria-label="Sign in with Google"
                    className="w-20 h-11 rounded-xl btn-3d-black disabled:opacity-60 flex items-center justify-center transition-all cursor-pointer"
                  >
                    {googleSubmitting ? (
                      <RefreshCw className="w-4 h-4 text-white animate-spin" />
                    ) : (
                      <svg
                        viewBox="0 0 24 24"
                        className="w-5 h-5"
                        aria-hidden="true"
                      >
                        <path
                          fill="#EA4335"
                          d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z"
                        />
                        <path
                          fill="#34A853"
                          d="M3.5 7.4l3.2 2.3C7.6 7.9 9.6 6.6 12 6.6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4c-3.7 0-6.9 2.1-8.5 5z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M12 21.6c2.6 0 4.8-.9 6.4-2.4l-3-2.4c-.8.5-1.9.9-3.4.9-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5c1.6 3.2 4.9 5.5 8.8 5.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M21.2 12.2c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.4-1.1 2.5-2 3.1l3 2.4c1.8-1.6 2.8-4.1 2.8-7.8z"
                        />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Public SEO Platform Overview, FAQ & Crawlable Footer */}
      <section
        aria-label="Option Trading Platform Overview"
        className="relative z-10 w-full border-t border-white/[0.06] bg-[#070a0f]/75 px-4 py-12"
      >
        <div className="max-w-5xl mx-auto space-y-10">
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <h2
              className="text-xl sm:text-2xl font-bold text-white tracking-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Option Trading – 24/7 Live OTC &amp; Forex Broker
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Trade binary options across live Forex currency pairs and 24/7 OTC markets with real-time
              candlestick charts, instant execution, competitive payouts up to 92%, and a free $10,000 Demo
              account.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <article className="rounded-xl border border-white/[0.08] bg-[#0d131d]/90 p-5">
              <h3 className="text-sm font-semibold text-[#00e676] mb-1.5">24/7 OTC &amp; Forex Markets</h3>
              <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                Access continuous OTC trading around the clock alongside live global Forex market sessions.
              </p>
            </article>
            <article className="rounded-xl border border-white/[0.08] bg-[#0d131d]/90 p-5">
              <h3 className="text-sm font-semibold text-[#38bdf8] mb-1.5">Free $10,000 Demo Account</h3>
              <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                Practice option trading risk-free with virtual funds before switching seamlessly to your Live
                account.
              </p>
            </article>
            <article className="rounded-xl border border-white/[0.08] bg-[#0d131d]/90 p-5">
              <h3 className="text-sm font-semibold text-[#f59e0b] mb-1.5">Up to 92% Payout</h3>
              <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                Fast settlement, transparent payout rates, live trade history, and daily UTC trader rankings.
              </p>
            </article>
          </div>

          <div className="max-w-3xl mx-auto space-y-2.5">
            <h2 className="text-base font-semibold text-white mb-3 text-center">
              Frequently Asked Questions
            </h2>
            <details className="rounded-xl border border-white/[0.08] bg-[#0d131d]/80 px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium text-slate-100">
                What is Option Trading?
              </summary>
              <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                Option Trading is an online binary options trading platform offering 24/7 OTC markets, live
                Forex currency pairs, interactive candlestick charts, and instant trade execution.
              </p>
            </details>
            <details className="rounded-xl border border-white/[0.08] bg-[#0d131d]/80 px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium text-slate-100">
                Does Option Trading offer a free demo account?
              </summary>
              <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                Yes. Every trader can practice strategies risk-free with a $10,000 free Demo account before
                trading on a Live account.
              </p>
            </details>
            <details className="rounded-xl border border-white/[0.08] bg-[#0d131d]/80 px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium text-slate-100">
                Are OTC markets available 24/7 on Option Trading?
              </summary>
              <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                Yes, OTC currency pairs remain open 24 hours a day, 7 days a week, alongside live global Forex
                market sessions.
              </p>
            </details>
            <details className="rounded-xl border border-white/[0.08] bg-[#0d131d]/80 px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium text-slate-100">
                What is the maximum payout on Option Trading?
              </summary>
              <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                Option Trading offers competitive payouts of up to 92% depending on the selected market pair
                and session conditions.
              </p>
            </details>
          </div>

          <footer className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-6 border-t border-white/[0.06] text-xs text-slate-400">
            <span>© {new Date().getFullYear()} Option Trading. Risk warning: trading involves risk of loss.</span>
            <nav aria-label="Footer" className="flex items-center gap-4">
              <a href="/about.html" className="hover:text-white transition-colors">
                About
              </a>
              <a href="/faq.html" className="hover:text-white transition-colors">
                FAQ
              </a>
              <a href="/sitemap.xml" className="hover:text-white transition-colors">
                Sitemap
              </a>
            </nav>
          </footer>
        </div>
      </section>

      {/* Info Modals (About us, FAQ, Blog, Forgot Password) - Obsidian Black 3D */}
      {infoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
          role="dialog"
          aria-modal="true"
        >
          <div className="relative overflow-hidden w-full max-w-lg rounded-2xl card-3d-black p-6">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00e676] via-[#38bdf8] to-[#f59e0b]"
            />
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                {infoModal === 'about' && <Building2 className="w-5 h-5 text-[#00e676]" />}
                {infoModal === 'faq' && <HelpCircle className="w-5 h-5 text-[#38bdf8]" />}
                {infoModal === 'blog' && <BookOpen className="w-5 h-5 text-[#f59e0b]" />}
                {infoModal === 'forgot' && <ShieldCheck className="w-5 h-5 text-[#38bdf8]" />}
                <h2 className="text-base font-bold text-white">
                  {infoModal === 'about' && 'About Option Trading'}
                  {infoModal === 'faq' && 'Frequently Asked Questions'}
                  {infoModal === 'blog' && 'Option Trading Insights'}
                  {infoModal === 'forgot' && 'Password Recovery'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-lg btn-3d-black flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {infoModal === 'about' && (
              <div className="pt-4 space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <p>
                  <strong className="text-white">Option Trading</strong> is a modern multi-asset digital options broker built for fast execution, transparent server-verified trade settlements, and 24/7 OTC &amp; live global Forex pairs.
                </p>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="rounded-xl well-3d-black p-3">
                    <div className="text-lg font-bold text-[#00e676]">Up to 92%</div>
                    <div className="text-[11px] text-slate-400">Fixed Binary Payouts</div>
                  </div>
                  <div className="rounded-xl well-3d-black p-3">
                    <div className="text-lg font-bold text-[#38bdf8]">$10,000</div>
                    <div className="text-[11px] text-slate-400">Instant Demo Balance</div>
                  </div>
                </div>
                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setInfoModal(null);
                      onEnterDemo();
                    }}
                    className="px-4 py-2 rounded-lg bg-gradient-to-b from-[#00e676] to-[#00b84a] hover:brightness-110 text-[#031409] text-xs font-extrabold cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_6px_16px_rgba(0,200,83,0.3)]"
                  >
                    Try Free Demo Account
                  </button>
                </div>
              </div>
            )}

            {infoModal === 'faq' && (
              <div className="pt-4 space-y-3 text-xs sm:text-[13px] text-slate-300">
                <div className="rounded-xl well-3d-black p-3">
                  <div className="font-semibold text-white mb-1">
                    How do I start trading on Option Trading?
                  </div>
                  <p className="text-slate-400">
                    Click Demo account anytime for a $10,000 practice balance with zero sign-up, or register with your Gmail to unlock live deposits, leaderboard rankings, and withdrawals.
                  </p>
                </div>
                <div className="rounded-xl well-3d-black p-3">
                  <div className="font-semibold text-white mb-1">
                    Are OTC markets available 24/7?
                  </div>
                  <p className="text-slate-400">
                    Yes. OTC Forex and Crypto pairs operate 24/7 with millisecond-accurate server settlement, while Live Interbank FX follows global market hours.
                  </p>
                </div>
                <div className="rounded-xl well-3d-black p-3">
                  <div className="font-semibold text-white mb-1">
                    How is my account secured?
                  </div>
                  <p className="text-slate-400">
                    Every credential login and live crypto withdrawal is protected with a 6-digit Gmail OTP verification step, or you can sign in seamlessly via Google.
                  </p>
                </div>
              </div>
            )}

            {infoModal === 'blog' && (
              <div className="pt-4 space-y-3 text-xs sm:text-[13px] text-slate-300">
                <article className="rounded-xl well-3d-black p-3.5">
                  <div className="text-[11px] font-semibold text-[#38bdf8] mb-1">MARKET STRATEGY</div>
                  <h3 className="font-bold text-white mb-1">
                    Reading 1-Minute Candlestick Momentum on OTC Pairs
                  </h3>
                  <p className="text-slate-400">
                    Wait for strong candle bodies near key support/resistance zones before locking 60-second Call or Put contracts with disciplined 2% stake sizing.
                  </p>
                </article>
                <article className="rounded-xl well-3d-black p-3.5">
                  <div className="text-[11px] font-semibold text-[#00e676] mb-1">PLATFORM GUIDE</div>
                  <h3 className="font-bold text-white mb-1">
                    Switching Seamlessly Between Demo Practice &amp; Live Trading
                  </h3>
                  <p className="text-slate-400">
                    Test indicators like RSI, EMA, and Bollinger Bands on your refillable $10,000 Demo wallet before executing live positions.
                  </p>
                </article>
              </div>
            )}

            {infoModal === 'forgot' && (
              <div className="pt-4 space-y-3 text-xs sm:text-[13px] text-slate-300">
                {forgotDoneMessage ? (
                  <div className="space-y-3">
                    <div
                      data-testid="forgot-password-success"
                      className="rounded-xl bg-[#00e676]/10 border border-[#00e676]/30 p-3.5 text-slate-200"
                    >
                      {forgotDoneMessage}
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setEmail(forgotEmail.trim());
                          setPassword('');
                          setError(null);
                          handleSwitchMode('login');
                          setInfoModal(null);
                          setTimeout(() => passwordInputRef.current?.focus(), 0);
                        }}
                        className="px-4 py-2 rounded-lg bg-gradient-to-b from-[#0ea5e9] to-[#0284c7] text-white text-xs font-bold cursor-pointer"
                      >
                        Back to Login
                      </button>
                    </div>
                  </div>
                ) : forgotPrompt ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setForgotError(null);
                      if (!isValidOtpCodeFormat(forgotOtp)) {
                        setForgotError('Enter the 6-digit verification code sent to your Gmail.');
                        return;
                      }
                      if (forgotNewPassword.length < 8) {
                        setForgotError('New password must be at least 8 characters.');
                        return;
                      }
                      if (forgotNewPassword !== forgotConfirmPassword) {
                        setForgotError('Passwords do not match.');
                        return;
                      }
                      if (!onVerifyPasswordReset) return;
                      setForgotLoading(true);
                      try {
                        const result = await onVerifyPasswordReset({
                          challengeToken: forgotPrompt.challengeToken,
                          otpCode: normalizeOtpInput(forgotOtp),
                          newPassword: forgotNewPassword,
                          confirmPassword: forgotConfirmPassword,
                        });
                        setForgotDoneMessage(result.message);
                      } catch (err) {
                        setForgotError(
                          err instanceof Error ? err.message : 'Unable to reset password.'
                        );
                      } finally {
                        setForgotLoading(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    {forgotPrompt.deliveryMode === 'SENT' ? (
                      <div className="rounded-xl bg-[#00e676]/10 border border-[#00e676]/30 p-3 text-slate-200">
                        We sent a 6-digit password reset code to{' '}
                        <strong className="text-white">{forgotPrompt.maskedEmail}</strong>. Check your Gmail inbox or spam folder.
                      </div>
                    ) : (
                      <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3 text-amber-100/90 leading-relaxed">
                        {forgotPrompt.deliveryMode === 'PREVIEW_ONLY'
                          ? `Email delivery is not configured on this host (${forgotPrompt.maskedEmail}). Sign in with Google above or configure email settings in hosting Environment Variables.`
                          : `Email delivery issue for ${forgotPrompt.maskedEmail}: ${forgotPrompt.emailError ?? 'Unable to send reset code.'}`}
                      </div>
                    )}
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={forgotOtp}
                      onChange={(e) => setForgotOtp(normalizeOtpInput(e.target.value))}
                      placeholder="6-digit verification code"
                      className="w-full h-11 well-3d-black focus:border-[#38bdf8] rounded-xl px-3.5 text-sm font-mono tracking-widest text-white focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={forgotNewPassword}
                      onChange={(e) => setForgotNewPassword(e.target.value)}
                      placeholder="New password (min 8 characters)"
                      className="w-full h-11 well-3d-black focus:border-[#38bdf8] rounded-xl px-3.5 text-sm text-white focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={forgotConfirmPassword}
                      onChange={(e) => setForgotConfirmPassword(e.target.value)}
                      placeholder="Confirm new password"
                      className="w-full h-11 well-3d-black focus:border-[#38bdf8] rounded-xl px-3.5 text-sm text-white focus:outline-none"
                    />
                    {forgotError && (
                      <div className="text-xs text-[#ff6b81] bg-[#ff2e54]/10 border border-[#ff2e54]/30 rounded-xl px-3 py-2">
                        {forgotError}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setForgotPrompt(null);
                          setForgotError(null);
                        }}
                        className="px-4 py-2 rounded-lg btn-3d-black text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        disabled={forgotLoading}
                        className="px-4 py-2 rounded-lg bg-gradient-to-b from-[#0ea5e9] to-[#0284c7] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                      >
                        {forgotLoading ? 'Updating...' : 'Update Password'}
                      </button>
                    </div>
                  </form>
                ) : forgotSent ? (
                  <div className="rounded-xl bg-[#00e676]/10 border border-[#00e676]/30 p-3.5 text-slate-200">
                    If <strong className="text-white">{forgotEmail}</strong> is registered with Option Trading, you can use Google Sign-In above for instant verified access or contact support to reset your password.
                  </div>
                ) : (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setForgotError(null);
                      if (!onRequestPasswordReset) {
                        setForgotSent(true);
                        return;
                      }
                      setForgotLoading(true);
                      try {
                        const prompt = await onRequestPasswordReset(forgotEmail.trim());
                        setForgotPrompt(prompt);
                      } catch (err) {
                        setForgotError(
                          err instanceof Error ? err.message : 'Unable to send password reset code.'
                        );
                      } finally {
                        setForgotLoading(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    <p className="text-slate-400">
                      Enter your registered Gmail/email address to receive a 6-digit password reset code, or use Google Sign-In above.
                    </p>
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="yourname@gmail.com"
                      className="w-full h-11 well-3d-black focus:border-[#38bdf8] rounded-xl px-3.5 text-sm text-white focus:outline-none"
                    />
                    {forgotError && (
                      <div className="text-xs text-[#ff6b81] bg-[#ff2e54]/10 border border-[#ff2e54]/30 rounded-xl px-3 py-2">
                        {forgotError}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setInfoModal(null)}
                        className="px-4 py-2 rounded-lg btn-3d-black text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={forgotLoading}
                        data-testid="forgot-password-continue-btn"
                        className="px-4 py-2 rounded-lg bg-gradient-to-b from-[#0ea5e9] to-[#0284c7] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                      >
                        {forgotLoading ? 'Sending...' : 'Send Reset Code'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
