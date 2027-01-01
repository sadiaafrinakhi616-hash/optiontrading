import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  Clock,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  Globe,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  Menu,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  TrendingUp,
  User,
  UserCheck,
  Wallet,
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
  DEFAULT_PAYMENT_METHODS,
  type PaymentMethodConfig,
} from '../shared/trading';
import {
  LANGUAGE_OPTIONS,
  type PlatformLanguage,
} from '../utils/platformSettings';
import { Logo } from './Logo';
import { HeroTerminalShowcase } from './HeroTerminalShowcase';
import type { AuthMode } from './AuthView';

const ThreeTradingChartBackground = lazy(() =>
  import('./ThreeTradingChartBackground').then((m) => ({
    default: m.ThreeTradingChartBackground,
  }))
);

type InfoModalTopic = 'about' | 'faq' | 'blog' | 'forgot' | 'terms' | 'privacy' | null;
type LandingView = 'home' | 'auth';

interface LandingAuthPageProps {
  initialMode?: AuthMode;
  language: PlatformLanguage;
  savedAccounts: SavedAccountEntry[];
  paymentMethods?: PaymentMethodConfig[];
  topPayoutPercent?: number;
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
    payments: string;
    aboutUs: string;
    faq: string;
    blog: string;
    logIn: string;
    signUp: string;
    openAccount: string;
    tryDemo: string;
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
    backToHome: string;
    countryHelper: string;
  }
> = {
  en: {
    demoAccount: 'Demo account',
    payments: 'Payments',
    aboutUs: 'About us',
    faq: 'FAQ',
    blog: 'Blog',
    logIn: 'Log in',
    signUp: 'Open account',
    openAccount: 'Open an account',
    tryDemo: 'Try free $10,000 demo',
    signInTitle: 'Welcome back',
    registerTitle: 'Create your account',
    loginTab: 'Login',
    registrationTab: 'Sign up',
    emailLabel: 'Email',
    passwordLabel: 'Password',
    fullNameLabel: 'Full Name',
    countryLabel: 'Country',
    confirmPasswordLabel: 'Confirm Password',
    rememberMe: 'Remember me',
    forgotPassword: 'Forgot password?',
    signInCta: 'Sign in',
    registerCta: 'Create account',
    signInVia: 'Or continue with',
    backToHome: 'Back to home',
    countryHelper: 'Shown with your flag on the leaderboard.',
  },
  bn: {
    demoAccount: 'ডেমো অ্যাকাউন্ট',
    payments: 'ডিপোজিট/উইথড্র',
    aboutUs: 'আমাদের সম্পর্কে',
    faq: 'প্রশ্নোত্তর',
    blog: 'ব্লগ',
    logIn: 'লগ ইন',
    signUp: 'অ্যাকাউন্ট খুলুন',
    openAccount: 'অ্যাকাউন্ট খুলুন',
    tryDemo: 'ফ্রি $10,000 ডেমো দেখুন',
    signInTitle: 'আবার স্বাগতম',
    registerTitle: 'নতুন অ্যাকাউন্ট তৈরি করুন',
    loginTab: 'লগইন',
    registrationTab: 'সাইন আপ',
    emailLabel: 'ইমেইল',
    passwordLabel: 'পাসওয়ার্ড',
    fullNameLabel: 'পুরো নাম',
    countryLabel: 'দেশ',
    confirmPasswordLabel: 'পাসওয়ার্ড নিশ্চিত করুন',
    rememberMe: 'মনে রাখুন',
    forgotPassword: 'পাসওয়ার্ড ভুলে গেছেন?',
    signInCta: 'সাইন ইন',
    registerCta: 'অ্যাকাউন্ট তৈরি করুন',
    signInVia: 'অথবা চালিয়ে যান',
    backToHome: 'হোমে ফিরে যান',
    countryHelper: 'লিডারবোর্ডে আপনার দেশের পতাকাসহ দেখানো হবে।',
  },
  es: {
    demoAccount: 'Cuenta demo',
    payments: 'Pagos',
    aboutUs: 'Sobre nosotros',
    faq: 'Preguntas',
    blog: 'Blog',
    logIn: 'Iniciar sesión',
    signUp: 'Abrir cuenta',
    openAccount: 'Abrir una cuenta',
    tryDemo: 'Prueba demo de $10,000',
    signInTitle: 'Bienvenido de nuevo',
    registerTitle: 'Crea tu cuenta',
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
    registerCta: 'Crear cuenta',
    signInVia: 'O continúa con',
    backToHome: 'Volver al inicio',
    countryHelper: 'Se muestra con tu bandera en la clasificación.',
  },
  hi: {
    demoAccount: 'डेमो अकाउंट',
    payments: 'भुगतान',
    aboutUs: 'हमारे बारे में',
    faq: 'सवाल-जवाब',
    blog: 'ब्लॉग',
    logIn: 'लॉग इन',
    signUp: 'अकाउंट खोलें',
    openAccount: 'अकाउंट खोलें',
    tryDemo: 'फ्री $10,000 डेमो आज़माएं',
    signInTitle: 'वापसी पर स्वागत है',
    registerTitle: 'अपना अकाउंट बनाएं',
    loginTab: 'लॉगिन',
    registrationTab: 'साइन अप',
    emailLabel: 'ईमेल',
    passwordLabel: 'पासवर्ड',
    fullNameLabel: 'पूरा नाम',
    countryLabel: 'देश',
    confirmPasswordLabel: 'पासवर्ड की पुष्टि करें',
    rememberMe: 'मुझे याद रखें',
    forgotPassword: 'पासवर्ड भूल गए?',
    signInCta: 'साइन इन',
    registerCta: 'अकाउंट बनाएं',
    signInVia: 'या जारी रखें',
    backToHome: 'होम पर लौटें',
    countryHelper: 'लीडरबोर्ड पर आपके देश के झंडे के साथ दिखाया जाएगा।',
  },
  pt: {
    demoAccount: 'Conta demo',
    payments: 'Pagamentos',
    aboutUs: 'Sobre nós',
    faq: 'Perguntas',
    blog: 'Blog',
    logIn: 'Entrar',
    signUp: 'Abrir conta',
    openAccount: 'Abrir uma conta',
    tryDemo: 'Testar demo de $10,000',
    signInTitle: 'Bem-vindo de volta',
    registerTitle: 'Crie sua conta',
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
    registerCta: 'Criar conta',
    signInVia: 'Ou continue com',
    backToHome: 'Voltar ao início',
    countryHelper: 'Exibido com sua bandeira no ranking.',
  },
};

function shortenConfirmation(text: string): string {
  const match = text.match(/~?\s*\d+\s*(sec|min|hr|hour)s?/i);
  if (match) return match[0].trim();
  if (/instant/i.test(text)) return 'Instant';
  return 'Fast';
}

function getMethodIcon(method: PaymentMethodConfig) {
  if (method.category === 'E_PAY') return Smartphone;
  if (method.category === 'BANKS') return CreditCard;
  return Wallet;
}

function prioritizeMethods(list: PaymentMethodConfig[]): PaymentMethodConfig[] {
  const preferredOrder = [
    'bkash',
    'nagad',
    'binance-pay',
    'bybit-pay',
    'trc20',
    'usdt-bep20',
    'usdt-erc20',
    'visa-mastercard',
    'usdt-polygon',
  ];
  return [...list].sort((a, b) => {
    const aIdx = preferredOrder.indexOf(a.id);
    const bIdx = preferredOrder.indexOf(b.id);
    if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
    if (aIdx !== -1) return -1;
    if (bIdx !== -1) return 1;
    if (a.popular && !b.popular) return -1;
    if (!a.popular && b.popular) return 1;
    return a.minAmount - b.minAmount;
  });
}

export const LandingAuthPage: React.FC<LandingAuthPageProps> = ({
  initialMode = 'login',
  language,
  savedAccounts,
  paymentMethods,
  topPayoutPercent = 92,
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
  const [activeView, setActiveView] = useState<LandingView>(
    initialMode === 'signup' ? 'auth' : 'home'
  );
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState('Bangladesh');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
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
  const [heroImgFailed, setHeroImgFailed] = useState(false);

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

  // Derive real Zentra Market broker payment & payout metrics
  const effectiveMethods = useMemo(() => {
    const source =
      paymentMethods && paymentMethods.length > 0
        ? paymentMethods
        : DEFAULT_PAYMENT_METHODS;
    return source.filter((m) => m.enabled);
  }, [paymentMethods]);

  const depositMethods = useMemo(
    () => prioritizeMethods(effectiveMethods.filter((m) => m.allowDeposit)),
    [effectiveMethods]
  );

  const withdrawMethods = useMemo(
    () => prioritizeMethods(effectiveMethods.filter((m) => m.allowWithdraw)),
    [effectiveMethods]
  );

  const minDepositUsd = useMemo(() => {
    if (depositMethods.length === 0) return 10;
    return Math.min(...depositMethods.map((m) => m.minAmount));
  }, [depositMethods]);

  const payoutDisplay = `${Math.max(85, Math.min(99, Math.round(topPayoutPercent)))}%`;

  const featuredChannelNames = useMemo(() => {
    const names = depositMethods.slice(0, 4).map((m) => m.label);
    return names.length > 0 ? names.join(', ') : 'bKash, Nagad, Binance Pay, USDT';
  }, [depositMethods]);

  useEffect(() => {
    if (initialMode === 'signup') {
      setMode('signup');
      setActiveView('auth');
    }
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

  const openAuthView = (nextMode: AuthMode, focusEmail = false) => {
    setMode(nextMode);
    setActiveView('auth');
    setOtpPrompt(null);
    setOtpCode('');
    setResendCooldown(0);
    setError(null);
    setDuplicateEmailHint(false);
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (focusEmail) {
      setTimeout(() => emailInputRef.current?.focus(), 80);
    }
  };

  const openHomeView = () => {
    setActiveView('home');
    setOtpPrompt(null);
    setError(null);
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToPayments = () => {
    setMobileNavOpen(false);
    if (activeView !== 'home') {
      setActiveView('home');
      setTimeout(() => {
        document.getElementById('broker-payments')?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      document.getElementById('broker-payments')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleSelectSavedGmail = (entry: SavedAccountEntry) => {
    setMode('login');
    setActiveView('auth');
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

    if (!acceptedTerms) {
      setError('Please confirm you are 18+ and accept the Service Agreement and Privacy Policy.');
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
      className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[#040709] text-white flex flex-col selection:bg-[#00e676]/25 selection:text-white"
    >
      {/* Background: Emerald Crystal Artwork on Home, subtle 3D chart on Auth */}
      {activeView === 'home' ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#040709]"
        >
          {!heroImgFailed && (
            <img
              src="/src/assets/images/zentra_hero_crystal_1798188033114.jpg"
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="w-full h-full object-cover object-right opacity-75"
            />
          )}
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(90deg, #040709 0%, rgba(4,7,9,0.92) 42%, rgba(4,7,9,0.52) 72%, rgba(4,7,9,0.68) 100%)',
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 82% 28%, rgba(0,230,118,0.16) 0%, rgba(4,7,9,0) 48%), linear-gradient(180deg, rgba(4,7,9,0.4) 0%, rgba(4,7,9,0) 24%, rgba(4,7,9,0.96) 100%)',
            }}
          />
        </div>
      ) : (
        <>
          <Suspense fallback={null}>
            <ThreeTradingChartBackground />
          </Suspense>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[1]"
            style={{
              background:
                'radial-gradient(circle at 50% 42%, rgba(4, 7, 9, 0.42) 0%, rgba(4, 7, 9, 0.78) 60%, rgba(3, 5, 7, 0.94) 100%)',
            }}
          />
        </>
      )}

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 w-full border-b border-white/[0.07] bg-[#05080b]/85 backdrop-blur-md">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={openHomeView}
            className="flex items-center cursor-pointer focus:outline-none shrink-0"
            aria-label="Zentra Market Home"
          >
            <Logo />
          </button>

          <nav
            aria-label="Broker Navigation"
            className="hidden lg:flex items-center gap-7 text-[13.5px] font-medium text-slate-300"
          >
            <button
              type="button"
              data-testid="landing-nav-demo"
              onClick={onEnterDemo}
              className="hover:text-[#00e676] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copy.demoAccount}
            </button>
            <button
              type="button"
              onClick={scrollToPayments}
              className="hover:text-[#00e676] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copy.payments}
            </button>
            <button
              type="button"
              data-testid="landing-nav-about"
              onClick={() => setInfoModal('about')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copy.aboutUs}
            </button>
            <button
              type="button"
              data-testid="landing-nav-faq"
              onClick={() => setInfoModal('faq')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copy.faq}
            </button>
            <button
              type="button"
              data-testid="landing-nav-blog"
              onClick={() => setInfoModal('blog')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copy.blog}
            </button>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {onOpenAffiliate && (
              <button
                type="button"
                data-testid="landing-nav-affiliate"
                onClick={onOpenAffiliate}
                className="hidden xl:inline-flex items-center justify-center h-9 px-3.5 rounded-full border border-[#00e676]/35 bg-[#00e676]/[0.06] hover:bg-[#00e676]/[0.12] text-[13px] font-semibold text-[#00e676] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Partner Program
              </button>
            )}

            <button
              type="button"
              data-testid="landing-header-login"
              onClick={() => openAuthView('login', true)}
              className="hidden sm:inline-flex items-center justify-center h-9 px-4 rounded-full border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-[13px] font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copy.logIn}
            </button>

            <button
              type="button"
              data-testid="landing-header-signup"
              onClick={() => openAuthView('signup', true)}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full bg-white hover:bg-slate-100 text-[#05080b] text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{copy.signUp}</span>
              <ArrowRight className="w-3.5 h-3.5 hidden sm:block" aria-hidden="true" />
            </button>

            {/* Language Selector */}
            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                data-testid="landing-lang-btn"
                onClick={() => setLangMenuOpen((prev) => !prev)}
                aria-expanded={langMenuOpen}
                aria-label="Select Language"
                className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-full border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07] text-xs font-semibold uppercase text-slate-200 transition-colors cursor-pointer shrink-0"
              >
                <Globe className="w-3.5 h-3.5 text-[#00e676]" aria-hidden="true" />
                <span>{language.toUpperCase()}</span>
                <ChevronDown className="w-3 h-3 text-slate-400" aria-hidden="true" />
              </button>

              {langMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-44 rounded-xl border border-white/[0.1] bg-[#0a0f12] shadow-[0_20px_50px_rgba(0,0,0,0.85)] py-1 z-40"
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
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-full border border-white/[0.1] bg-white/[0.03] text-slate-200 cursor-pointer shrink-0"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-white/[0.08] bg-[#06090c] px-4 py-3 flex flex-col gap-1">
            {onOpenAffiliate && (
              <button
                type="button"
                data-testid="landing-mobile-affiliate"
                onClick={() => {
                  setMobileNavOpen(false);
                  onOpenAffiliate();
                }}
                className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-[#00e676] hover:bg-white/[0.05] cursor-pointer"
              >
                Partner Program
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                onEnterDemo();
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-white hover:bg-white/[0.05] cursor-pointer"
            >
              {copy.demoAccount}
            </button>
            <button
              type="button"
              onClick={scrollToPayments}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {copy.payments}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setInfoModal('about');
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {copy.aboutUs}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setInfoModal('faq');
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {copy.faq}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setInfoModal('blog');
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-200 hover:bg-white/[0.05] cursor-pointer"
            >
              {copy.blog}
            </button>
            <button
              type="button"
              onClick={() => openAuthView('login', true)}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-[#00e676] hover:bg-white/[0.05] cursor-pointer"
            >
              {copy.logIn}
            </button>
          </div>
        )}
      </header>

      {activeView === 'home' ? (
        <main className="relative z-10 flex-1 flex flex-col">
          {/* Split Hero Section */}
          <section className="max-w-[1320px] w-full mx-auto px-4 sm:px-8 pt-10 pb-12 sm:pt-16 sm:pb-16 lg:pt-20 lg:pb-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              {/* Left Copy & Primary CTAs */}
              <div className="lg:col-span-5 flex flex-col items-start">
                <p className="text-[11.5px] sm:text-xs font-semibold tracking-[0.16em] uppercase text-[#00e676]/90 mb-4">
                  24/7 OTC &amp; Live Forex · Zentra Market
                </p>

                <h1
                  data-testid="landing-hero-heading"
                  className="text-[42px] sm:text-[56px] xl:text-[66px] font-extrabold leading-[1.03] tracking-[-0.03em] text-white"
                  style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
                >
                  Trade Markets
                  <span className="block bg-gradient-to-r from-[#00e676] via-[#26f598] to-[#0db870] bg-clip-text text-transparent">
                    Without Limits
                  </span>
                </h1>

                <p className="mt-5 text-[15px] sm:text-[16.5px] text-slate-300/95 leading-[1.62] max-w-[520px]">
                  Execute fast digital options across global Forex, Crypto, and round-the-clock
                  OTC pairs with payouts up to{' '}
                  <span className="font-semibold text-white tabular-nums">{payoutDisplay}</span>.
                  Start from{' '}
                  <span className="font-semibold text-white tabular-nums">${minDepositUsd}</span>{' '}
                  using {featuredChannelNames}, and manage deposits or withdrawals anytime.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3.5">
                  <button
                    type="button"
                    data-testid="landing-hero-open-account"
                    onClick={() => openAuthView('signup', true)}
                    className="inline-flex items-center justify-center gap-2.5 h-12 px-7 rounded-full bg-white hover:bg-slate-100 text-[#05080b] text-[14.5px] font-extrabold shadow-[0_12px_36px_rgba(255,255,255,0.14)] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <span>{copy.openAccount}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    data-testid="landing-hero-demo"
                    onClick={onEnterDemo}
                    className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-full border border-white/[0.16] bg-[#0a0e12]/80 hover:bg-white/[0.08] text-white text-[14px] font-semibold transition-all cursor-pointer whitespace-nowrap"
                  >
                    <TrendingUp className="w-4 h-4 text-[#00e676]" aria-hidden="true" />
                    <span>{copy.tryDemo}</span>
                  </button>
                </div>

                <p className="mt-4 text-xs text-slate-400">
                  Instant access to a $10,000 demo wallet · Protected with Gmail OTP &amp; Google Sign-In
                </p>
              </div>

              {/* Right Live Broker Terminal + Overlapping Phone Active Trade Showcase */}
              <div className="lg:col-span-7 relative">
                <HeroTerminalShowcase topPayoutPercent={topPayoutPercent} />
              </div>
            </div>
          </section>

          {/* Broker Highlights Strip */}
          <section
            aria-label="Broker Highlights"
            className="w-full border-y border-white/[0.08] bg-[#060a0d]/85 backdrop-blur-sm"
          >
            <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-7 grid grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-[#00e676]">
                  <Wallet className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="text-2xl sm:text-[28px] font-extrabold text-white tabular-nums tracking-tight">
                    ${minDepositUsd}
                  </span>
                </div>
                <span className="text-xs sm:text-[13px] text-slate-400">Minimum deposit</span>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-[#00e676]">
                  <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="text-2xl sm:text-[28px] font-extrabold text-white tabular-nums tracking-tight">
                    ~1 min
                  </span>
                </div>
                <span className="text-xs sm:text-[13px] text-slate-400">Typical payment verification</span>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-[#00e676]">
                  <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="text-2xl sm:text-[28px] font-extrabold text-white tabular-nums tracking-tight">
                    Up to {payoutDisplay}
                  </span>
                </div>
                <span className="text-xs sm:text-[13px] text-slate-400">OTC &amp; live Forex payout</span>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-[#00e676]">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="text-2xl sm:text-[28px] font-extrabold text-white tracking-tight">
                    24/7
                  </span>
                </div>
                <span className="text-xs sm:text-[13px] text-slate-400">OTP-secured withdrawals</span>
              </div>
            </div>
          </section>

          {/* Real Broker Deposits & Withdrawals Directory */}
          <section
            id="broker-payments"
            aria-label="Zentra Market Deposits and Withdrawals"
            className="w-full bg-[#040709]/95 py-14 sm:py-18"
          >
            <div className="max-w-[1320px] mx-auto px-4 sm:px-8">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-9">
                <div className="max-w-2xl">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#00e676] mb-2">
                    Funding &amp; Payouts
                  </p>
                  <h2
                    className="text-2xl sm:text-[34px] font-extrabold tracking-tight text-white"
                    style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
                  >
                    Real deposit &amp; withdrawal methods built for Zentra Market
                  </h2>
                  <p className="mt-2.5 text-sm text-slate-400 leading-relaxed">
                    Fund with local E-Wallets, cards, or multi-chain crypto. Every channel below
                    reflects the live options configured on your Zentra Market account.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => openAuthView('signup', true)}
                  className="self-start md:self-auto inline-flex items-center gap-1.5 text-sm font-semibold text-[#00e676] hover:text-[#4dffab] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Start with ${minDepositUsd}</span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Deposit Methods */}
                <div className="rounded-2xl border border-white/[0.08] bg-[#080c10] overflow-hidden">
                  <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-white">Deposit methods</h3>
                      <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        {depositMethods.length} active channels · From ${minDepositUsd}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#00e676] tabular-nums">
                      0% broker fee
                    </span>
                  </div>
                  <div className="divide-y divide-white/[0.06]">
                    {depositMethods.slice(0, 7).map((method) => {
                      const Icon = getMethodIcon(method);
                      return (
                        <div
                          key={`dep-${method.id}`}
                          className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-[#10161c] border border-white/[0.07] flex items-center justify-center shrink-0 text-[#00e676]">
                              <Icon className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-white truncate">
                                {method.label}
                              </div>
                              <div className="text-xs text-slate-400 truncate">
                                {method.networkName}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-sm font-bold text-white tabular-nums">
                              Min ${method.minAmount}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {shortenConfirmation(method.confirmations)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Withdrawal Methods */}
                <div className="rounded-2xl border border-white/[0.08] bg-[#080c10] overflow-hidden">
                  <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-white">Withdrawal methods</h3>
                      <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        {withdrawMethods.length} active channels · OTP verified
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-300">24/7 requests</span>
                  </div>
                  <div className="divide-y divide-white/[0.06]">
                    {withdrawMethods.slice(0, 7).map((method) => {
                      const Icon = getMethodIcon(method);
                      return (
                        <div
                          key={`wd-${method.id}`}
                          className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-[#10161c] border border-white/[0.07] flex items-center justify-center shrink-0 text-slate-200">
                              <Icon className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-white truncate">
                                {method.label}
                              </div>
                              <div className="text-xs text-slate-400 truncate">
                                {method.networkName}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-sm font-bold text-white tabular-nums">
                              Min ${method.minAmount}
                            </div>
                            <div className="text-[11px] text-[#00e676]/90">Direct payout</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Public SEO Platform Overview, FAQ & Footer */}
          <section
            aria-label="Zentra Market Platform Overview"
            className="w-full border-t border-white/[0.06] bg-[#05080b] px-4 sm:px-8 py-12 sm:py-14"
          >
            <div className="max-w-[1320px] mx-auto space-y-10">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <article className="rounded-xl border border-white/[0.07] bg-[#090d11] p-5">
                  <h3 className="text-sm font-bold text-white mb-1.5">24/7 OTC &amp; Forex Pairs</h3>
                  <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                    Access continuous OTC trading around the clock alongside live global Forex
                    currency pairs with smooth multi-timeframe charts.
                  </p>
                </article>
                <article className="rounded-xl border border-white/[0.07] bg-[#090d11] p-5">
                  <h3 className="text-sm font-bold text-white mb-1.5">Free $10,000 Demo Wallet</h3>
                  <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                    Test indicators and practice entries risk-free with virtual funds before
                    switching straight to your live Zentra Market balance.
                  </p>
                </article>
                <article className="rounded-xl border border-white/[0.07] bg-[#090d11] p-5">
                  <h3 className="text-sm font-bold text-white mb-1.5">
                    Transparent {payoutDisplay} Max Payout
                  </h3>
                  <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                    Server-verified execution, live trade history, and daily trader leaderboard
                    rankings separated cleanly by country flag.
                  </p>
                </article>
              </div>

              <div className="max-w-3xl mx-auto space-y-2.5">
                <h2 className="text-lg font-bold text-white mb-4 text-center">
                  Frequently Asked Questions
                </h2>
                <details className="rounded-xl border border-white/[0.08] bg-[#090d11] px-4 py-3 text-sm">
                  <summary className="cursor-pointer font-medium text-slate-100">
                    What is Zentra Market?
                  </summary>
                  <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                    Zentra Market is an online binary options broker offering 24/7 OTC markets, live
                    Forex pairs, interactive candlestick charts, and instant trade execution.
                  </p>
                </details>
                <details className="rounded-xl border border-white/[0.08] bg-[#090d11] px-4 py-3 text-sm">
                  <summary className="cursor-pointer font-medium text-slate-100">
                    How much is the minimum deposit on Zentra Market?
                  </summary>
                  <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                    Deposits start from ${minDepositUsd} via {featuredChannelNames} and other
                    enabled crypto or local E-Wallet channels.
                  </p>
                </details>
                <details className="rounded-xl border border-white/[0.08] bg-[#090d11] px-4 py-3 text-sm">
                  <summary className="cursor-pointer font-medium text-slate-100">
                    Does Zentra Market offer a free demo account?
                  </summary>
                  <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                    Yes. Every trader gets a $10,000 demo balance to practice risk-free before
                    moving to a live account.
                  </p>
                </details>
                <details className="rounded-xl border border-white/[0.08] bg-[#090d11] px-4 py-3 text-sm">
                  <summary className="cursor-pointer font-medium text-slate-100">
                    What is the maximum payout on Zentra Market?
                  </summary>
                  <p className="mt-2 text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                    Payouts reach up to {payoutDisplay} depending on the selected market pair and
                    active session conditions.
                  </p>
                </details>
              </div>

              <footer className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-6 border-t border-white/[0.06] text-xs text-slate-400">
                <span>
                  © {new Date().getFullYear()} Zentra Market. Risk warning: trading involves risk
                  of loss.
                </span>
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
        </main>
      ) : (
        /* Dedicated Obsidian Signup / Login View */
        <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-5 sm:py-7">
          <div className="w-full max-w-[448px] flex flex-col">
            <button
              type="button"
              data-testid="landing-back-home-btn"
              onClick={openHomeView}
              className="self-start inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors mb-3 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copy.backToHome}</span>
            </button>

            <div className="relative w-full rounded-2xl border border-white/[0.09] bg-[#080b0e]/95 px-5 py-5 sm:px-7 sm:py-6 shadow-[0_32px_90px_rgba(0,0,0,0.88)]">
              <div className="mb-4">
                <h1
                  data-testid="landing-hero-heading"
                  className="text-[22px] sm:text-[24px] font-extrabold tracking-tight text-white"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {otpPrompt
                    ? 'Verify Gmail OTP'
                    : mode === 'login'
                      ? copy.signInTitle
                      : copy.registerTitle}
                </h1>
                <p className="mt-1 text-xs sm:text-[13px] text-slate-400">
                  {otpPrompt
                    ? 'Enter the 6-digit security code sent to your inbox.'
                    : mode === 'login'
                      ? 'Sign in to continue trading on Zentra Market.'
                      : `Start with a free $10,000 demo wallet · Min live deposit $${minDepositUsd}`}
                </p>
              </div>

              {otpPrompt ? (
                <form
                  onSubmit={(e) => void handleVerifyOtpSubmit(e)}
                  data-testid="landing-otp-form"
                  className="flex flex-col gap-4"
                >
                  <div className="flex flex-col gap-2">
                    {otpPrompt.deliveryMode === 'SENT' ? (
                      <>
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00e676]">
                          <MailCheck className="w-4 h-4 shrink-0" />
                          <span>Gmail Security Verification</span>
                        </div>
                        <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">
                          We sent a 6-digit verification code to {otpPrompt.maskedEmail}. Enter it
                          below to access your Zentra Market account.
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
                          No OTP email was sent to {otpPrompt.maskedEmail} because email credentials
                          are not set on this server. Add{' '}
                          <span className="font-mono text-white">GMAIL_USER</span> &amp;{' '}
                          <span className="font-mono text-white">GMAIL_APP_PASSWORD</span> (or{' '}
                          <span className="font-mono text-white">RESEND_API_KEY</span>) and{' '}
                          <span className="font-mono text-white">SESSION_SECRET</span> in your
                          host&apos;s Environment Variables and redeploy, or go back and use Google
                          Sign-In.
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

                  <div>
                    <label
                      htmlFor="landing-otp-code"
                      className="block text-[11px] font-semibold tracking-[0.08em] uppercase text-slate-400 mb-1.5"
                    >
                      6-Digit OTP Code
                    </label>
                    <div className="h-12 rounded-xl border border-white/[0.1] bg-[#050709] focus-within:border-[#00e676]/70 flex items-center gap-3 px-2.5 transition-colors">
                      <div className="w-8 h-8 rounded-lg bg-[#11151a] border border-white/[0.06] flex items-center justify-center shrink-0 text-[#00e676]">
                        <KeyRound className="w-4 h-4" aria-hidden="true" />
                      </div>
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
                        className="flex-1 min-w-0 bg-transparent text-lg font-mono tracking-[0.35em] text-white placeholder:text-slate-600 focus:outline-none"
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
                    className="w-full h-12 rounded-full bg-gradient-to-b from-[#34ff9a] via-[#12f082] to-[#02d16b] hover:brightness-105 disabled:opacity-60 text-[#03150b] font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_0_28px_rgba(0,230,118,0.36)]"
                  >
                    <span>{submitting ? 'Verifying...' : 'Verify OTP & Sign in'}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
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
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00e676] disabled:text-slate-500 hover:underline cursor-pointer disabled:cursor-not-allowed"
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
                <div className="flex flex-col gap-3.5">
                  {/* Minimal Segmented Switcher */}
                  <div
                    role="tablist"
                    aria-label="Account Action"
                    className="grid grid-cols-2 p-1 rounded-xl border border-white/[0.08] bg-[#050709]"
                  >
                    <button
                      type="button"
                      role="tab"
                      data-testid="landing-tab-login"
                      aria-selected={mode === 'login'}
                      onClick={() => openAuthView('login')}
                      className={`h-9 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        mode === 'login'
                          ? 'bg-[#12181f] text-white border border-white/[0.1]'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      {copy.loginTab}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      data-testid="landing-tab-signup"
                      aria-selected={mode === 'signup'}
                      onClick={() => openAuthView('signup')}
                      className={`h-9 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        mode === 'signup'
                          ? 'bg-[#0c1f16] text-[#00e676] border border-[#00e676]/35'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      {copy.registrationTab}
                    </button>
                  </div>

                  {/* Remembered Accounts Quick-Pick */}
                  {mode === 'login' && savedAccounts.length > 0 && (
                    <div className="rounded-xl border border-white/[0.08] bg-[#050709] p-2.5 flex flex-col gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 px-1">
                        <UserCheck className="w-3.5 h-3.5 text-[#00e676]" aria-hidden="true" />
                        <span>Saved Accounts</span>
                      </div>
                      {savedAccounts.slice(0, 2).map((saved) => (
                        <div
                          key={saved.userId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#0c1014] px-3 py-2"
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

                  <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
                    {mode === 'signup' && (
                      <div>
                        <label
                          htmlFor="landing-fullname"
                          className="block text-[11px] font-semibold tracking-[0.08em] uppercase text-slate-400 mb-1.5"
                        >
                          {copy.fullNameLabel}
                        </label>
                        <div className="h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus-within:border-[#00e676]/70 flex items-center gap-3 px-2.5 transition-colors">
                          <div className="w-8 h-8 rounded-lg bg-[#11151a] border border-white/[0.06] flex items-center justify-center shrink-0 text-slate-400">
                            <User className="w-4 h-4" aria-hidden="true" />
                          </div>
                          <input
                            id="landing-fullname"
                            name="name"
                            type="text"
                            autoComplete="name"
                            required
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Your full name"
                            className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    {/* Email Input */}
                    <div>
                      <label
                        htmlFor="landing-email"
                        className="block text-[11px] font-semibold tracking-[0.08em] uppercase text-slate-400 mb-1.5"
                      >
                        {copy.emailLabel}
                      </label>
                      <div className="h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus-within:border-[#00e676]/70 flex items-center gap-3 px-2.5 transition-colors">
                        <div className="w-8 h-8 rounded-lg bg-[#11151a] border border-white/[0.06] flex items-center justify-center shrink-0 text-slate-400">
                          <Mail className="w-4 h-4" aria-hidden="true" />
                        </div>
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
                          placeholder="name@example.com"
                          className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Password Input */}
                    <div>
                      <label
                        htmlFor="landing-password"
                        className="block text-[11px] font-semibold tracking-[0.08em] uppercase text-slate-400 mb-1.5"
                      >
                        {copy.passwordLabel}
                      </label>
                      <div className="h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus-within:border-[#00e676]/70 flex items-center gap-3 px-2.5 transition-colors">
                        <div className="w-8 h-8 rounded-lg bg-[#11151a] border border-white/[0.06] flex items-center justify-center shrink-0 text-slate-400">
                          <Lock className="w-4 h-4" aria-hidden="true" />
                        </div>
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
                          placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter password'}
                          className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer shrink-0"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {mode === 'signup' && (
                      <>
                        <div>
                          <label
                            htmlFor="landing-confirm-password"
                            className="block text-[11px] font-semibold tracking-[0.08em] uppercase text-slate-400 mb-1.5"
                          >
                            {copy.confirmPasswordLabel}
                          </label>
                          <div className="h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus-within:border-[#00e676]/70 flex items-center gap-3 px-2.5 transition-colors">
                            <div className="w-8 h-8 rounded-lg bg-[#11151a] border border-white/[0.06] flex items-center justify-center shrink-0 text-slate-400">
                              <Lock className="w-4 h-4" aria-hidden="true" />
                            </div>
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
                              className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
                            />
                          </div>
                        </div>

                        {/* Country Input with Leaderboard Flag Hint */}
                        <div>
                          <label
                            htmlFor="landing-country"
                            className="block text-[11px] font-semibold tracking-[0.08em] uppercase text-slate-400 mb-1.5"
                          >
                            {copy.countryLabel}
                          </label>
                          <div className="relative h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus-within:border-[#00e676]/70 flex items-center gap-3 px-2.5 transition-colors">
                            <div className="w-8 h-8 rounded-lg bg-[#11151a] border border-white/[0.06] flex items-center justify-center shrink-0 text-slate-400">
                              <Globe className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <select
                              id="landing-country"
                              name="country"
                              value={country}
                              onChange={(e) => setCountry(e.target.value)}
                              className="flex-1 min-w-0 bg-transparent text-sm text-white focus:outline-none appearance-none pr-6 cursor-pointer"
                            >
                              {COUNTRIES.map((c) => (
                                <option key={c} value={c} className="bg-[#090d11] text-white">
                                  {c}
                                </option>
                              ))}
                            </select>
                            <ChevronDown
                              className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3"
                              aria-hidden="true"
                            />
                          </div>
                          <p className="mt-1.5 text-[11.5px] text-slate-500">
                            {copy.countryHelper}
                          </p>
                        </div>
                      </>
                    )}

                    {/* Login Remember / Forgot OR Signup 18+ Agreement */}
                    {mode === 'login' ? (
                      <div className="flex items-center justify-between gap-2 text-xs pt-0.5">
                        <label
                          htmlFor="landing-remember-me"
                          className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none"
                        >
                          <input
                            id="landing-remember-me"
                            type="checkbox"
                            checked={rememberMe}
                            onChange={(e) => setRememberMe(e.target.checked)}
                            className="w-4 h-4 rounded border-white/20 bg-[#050709] accent-[#00e676] cursor-pointer"
                          />
                          <span>{copy.rememberMe}</span>
                        </label>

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
                          className="text-[#00e676] hover:text-[#4dffab] font-medium hover:underline cursor-pointer"
                        >
                          {copy.forgotPassword}
                        </button>
                      </div>
                    ) : (
                      <label
                        htmlFor="landing-accept-terms"
                        className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none pt-0.5 leading-relaxed"
                      >
                        <span className="relative mt-0.5 shrink-0">
                          <input
                            id="landing-accept-terms"
                            type="checkbox"
                            checked={acceptedTerms}
                            onChange={(e) => setAcceptedTerms(e.target.checked)}
                            className="sr-only peer"
                          />
                          <span className="w-[18px] h-[18px] rounded-[5px] border border-white/[0.18] bg-[#050709] peer-checked:bg-[#00e676] peer-checked:border-[#00e676] flex items-center justify-center transition-colors">
                            {acceptedTerms && (
                              <Check className="w-3 h-3 text-[#03150b] stroke-[3]" aria-hidden="true" />
                            )}
                          </span>
                        </span>
                        <span>
                          I am 18+, and I accept the{' '}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              setInfoModal('terms');
                            }}
                            className="text-[#00e676] font-semibold hover:underline cursor-pointer"
                          >
                            Service Agreement
                          </button>{' '}
                          and{' '}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              setInfoModal('privacy');
                            }}
                            className="text-[#00e676] font-semibold hover:underline cursor-pointer"
                          >
                            Privacy Policy
                          </button>
                        </span>
                      </label>
                    )}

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
                              openAuthView('login');
                              setTimeout(() => passwordInputRef.current?.focus(), 0);
                            }}
                            className="self-start text-[11px] font-bold text-[#00e676] hover:underline cursor-pointer"
                          >
                            Switch to Login with {email} →
                          </button>
                        )}
                      </div>
                    )}

                    {/* Glowing Emerald Pill CTA */}
                    <button
                      type="submit"
                      disabled={submitting}
                      data-testid="landing-submit-btn"
                      className="w-full h-12 rounded-full bg-gradient-to-b from-[#3eff9f] via-[#13f083] to-[#00cc66] hover:brightness-105 disabled:opacity-60 text-[#03160c] font-bold text-[14.5px] flex items-center justify-center gap-2 transition-all cursor-pointer mt-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.5),0_0_32px_rgba(0,230,118,0.34)]"
                    >
                      <span>
                        {submitting
                          ? mode === 'login'
                            ? 'Signing in...'
                            : 'Creating account...'
                          : mode === 'login'
                            ? copy.signInCta
                            : copy.registerCta}
                      </span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>

                    {mode === 'signup' && (
                      <p className="text-[11.5px] text-center text-slate-500">
                        You&apos;ll start on your $10,000 demo balance right after signup.
                      </p>
                    )}
                  </form>

                  {/* Divider + Google Sign-In */}
                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-white/[0.08]" />
                    <span className="text-[11.5px] text-slate-500 font-medium">{copy.signInVia}</span>
                    <div className="h-px flex-1 bg-white/[0.08]" />
                  </div>

                  <button
                    type="button"
                    data-testid="landing-google-btn"
                    disabled={googleSubmitting}
                    onClick={() => void handleGoogleClick()}
                    aria-label="Continue with Google"
                    className="w-full h-11 rounded-full border border-white/[0.1] bg-[#0d1115] hover:bg-[#141a20] disabled:opacity-60 flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-100 transition-colors cursor-pointer"
                  >
                    {googleSubmitting ? (
                      <RefreshCw className="w-4 h-4 text-white animate-spin" />
                    ) : (
                      <>
                        <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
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
                        <span>Continue with Google</span>
                      </>
                    )}
                  </button>

                  {/* Footer Mode Switch */}
                  <div className="text-center text-xs text-slate-400 pt-1">
                    {mode === 'signup' ? (
                      <>
                        Already have an account?{' '}
                        <button
                          type="button"
                          onClick={() => openAuthView('login', true)}
                          className="text-[#00e676] font-semibold hover:underline cursor-pointer"
                        >
                          Sign in
                        </button>
                      </>
                    ) : (
                      <>
                        New to Zentra Market?{' '}
                        <button
                          type="button"
                          onClick={() => openAuthView('signup', true)}
                          className="text-[#00e676] font-semibold hover:underline cursor-pointer"
                        >
                          Open an account
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>
      )}

      {/* Info Modals (About, FAQ, Blog, Forgot Password, Terms, Privacy) */}
      {infoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="relative overflow-hidden w-full max-w-lg rounded-2xl border border-white/[0.1] bg-[#090d11] shadow-[0_32px_90px_rgba(0,0,0,0.9)] p-6">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                {infoModal === 'about' && <Building2 className="w-5 h-5 text-[#00e676]" />}
                {infoModal === 'faq' && <HelpCircle className="w-5 h-5 text-[#00e676]" />}
                {infoModal === 'blog' && <BookOpen className="w-5 h-5 text-[#00e676]" />}
                {infoModal === 'forgot' && <ShieldCheck className="w-5 h-5 text-[#00e676]" />}
                {(infoModal === 'terms' || infoModal === 'privacy') && (
                  <FileText className="w-5 h-5 text-[#00e676]" />
                )}
                <h2 className="text-base font-bold text-white">
                  {infoModal === 'about' && 'About Zentra Market'}
                  {infoModal === 'faq' && 'Frequently Asked Questions'}
                  {infoModal === 'blog' && 'Zentra Market Insights'}
                  {infoModal === 'forgot' && 'Password Recovery'}
                  {infoModal === 'terms' && 'Service Agreement'}
                  {infoModal === 'privacy' && 'Privacy Policy'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-lg border border-white/[0.1] bg-white/[0.03] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {infoModal === 'about' && (
              <div className="pt-4 space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <p>
                  <strong className="text-white">Zentra Market</strong> is a multi-asset digital
                  options broker built for fast execution, transparent server-verified trade
                  settlements, and 24/7 OTC &amp; live global Forex pairs.
                </p>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="rounded-xl border border-white/[0.07] bg-[#05080b] p-3">
                    <div className="text-lg font-bold text-[#00e676] tabular-nums">
                      Up to {payoutDisplay}
                    </div>
                    <div className="text-[11px] text-slate-400">Fixed Binary Payouts</div>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] bg-[#05080b] p-3">
                    <div className="text-lg font-bold text-white tabular-nums">$10,000</div>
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
                    className="px-4 py-2 rounded-full bg-[#00e676] hover:brightness-105 text-[#03150b] text-xs font-extrabold cursor-pointer"
                  >
                    Try Free Demo Account
                  </button>
                </div>
              </div>
            )}

            {infoModal === 'faq' && (
              <div className="pt-4 space-y-3 text-xs sm:text-[13px] text-slate-300">
                <div className="rounded-xl border border-white/[0.07] bg-[#05080b] p-3">
                  <div className="font-semibold text-white mb-1">
                    How do I start trading on Zentra Market?
                  </div>
                  <p className="text-slate-400">
                    Click Demo account anytime for a $10,000 practice balance, or create an account
                    with your email to unlock live deposits, leaderboard rankings, and withdrawals.
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#05080b] p-3">
                  <div className="font-semibold text-white mb-1">
                    Which deposit &amp; withdrawal methods are supported?
                  </div>
                  <p className="text-slate-400">
                    Fund from ${minDepositUsd} via {featuredChannelNames}, plus all active crypto
                    and local E-Wallet options shown in your account cashier.
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#05080b] p-3">
                  <div className="font-semibold text-white mb-1">
                    How is my account secured?
                  </div>
                  <p className="text-slate-400">
                    Credential logins and live withdrawals are protected with a 6-digit Gmail OTP
                    verification step, or you can sign in seamlessly via Google.
                  </p>
                </div>
              </div>
            )}

            {infoModal === 'blog' && (
              <div className="pt-4 space-y-3 text-xs sm:text-[13px] text-slate-300">
                <article className="rounded-xl border border-white/[0.07] bg-[#05080b] p-3.5">
                  <div className="text-[11px] font-semibold text-[#00e676] mb-1">
                    MARKET STRATEGY
                  </div>
                  <h3 className="font-bold text-white mb-1">
                    Reading 1-Minute Candlestick Momentum on OTC Pairs
                  </h3>
                  <p className="text-slate-400">
                    Wait for strong candle bodies near key support/resistance zones before locking
                    60-second Call or Put contracts with disciplined stake sizing.
                  </p>
                </article>
                <article className="rounded-xl border border-white/[0.07] bg-[#05080b] p-3.5">
                  <div className="text-[11px] font-semibold text-[#00e676] mb-1">
                    PLATFORM GUIDE
                  </div>
                  <h3 className="font-bold text-white mb-1">
                    Switching Seamlessly Between Demo Practice &amp; Live Trading
                  </h3>
                  <p className="text-slate-400">
                    Test indicators like RSI, EMA, and Bollinger Bands on your refillable $10,000
                    Demo wallet before executing live positions.
                  </p>
                </article>
              </div>
            )}

            {infoModal === 'terms' && (
              <div className="pt-4 space-y-3 text-xs sm:text-[13px] text-slate-300 leading-relaxed">
                <p>
                  By creating a Zentra Market account, you confirm that you are at least 18 years
                  old and legally permitted to participate in digital options trading in your
                  jurisdiction.
                </p>
                <p className="text-slate-400">
                  Trading involves significant risk of loss. Practice with your $10,000 Demo wallet
                  before committing live funds. Deposits and withdrawals must use wallets or
                  accounts owned by the registered account holder.
                </p>
              </div>
            )}

            {infoModal === 'privacy' && (
              <div className="pt-4 space-y-3 text-xs sm:text-[13px] text-slate-300 leading-relaxed">
                <p>
                  Zentra Market collects only the account information needed to secure your logins,
                  process deposit/withdrawal requests, and display your chosen country flag on the
                  trader leaderboard.
                </p>
                <p className="text-slate-400">
                  Account emails and credentials are never sold to third parties. Security OTP codes
                  are used strictly for verification and account recovery.
                </p>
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
                          openAuthView('login');
                          setInfoModal(null);
                          setTimeout(() => passwordInputRef.current?.focus(), 0);
                        }}
                        className="px-4 py-2 rounded-full bg-[#00e676] text-[#03150b] text-xs font-bold cursor-pointer"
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
                        <strong className="text-white">{forgotPrompt.maskedEmail}</strong>. Check
                        your Gmail inbox or spam folder.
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
                      className="w-full h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus:border-[#00e676] px-3.5 text-sm font-mono tracking-widest text-white focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={forgotNewPassword}
                      onChange={(e) => setForgotNewPassword(e.target.value)}
                      placeholder="New password (min 8 characters)"
                      className="w-full h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus:border-[#00e676] px-3.5 text-sm text-white focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={forgotConfirmPassword}
                      onChange={(e) => setForgotConfirmPassword(e.target.value)}
                      placeholder="Confirm new password"
                      className="w-full h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus:border-[#00e676] px-3.5 text-sm text-white focus:outline-none"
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
                        className="px-4 py-2 rounded-full border border-white/[0.1] text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        disabled={forgotLoading}
                        className="px-4 py-2 rounded-full bg-[#00e676] disabled:opacity-60 text-[#03150b] text-xs font-bold cursor-pointer"
                      >
                        {forgotLoading ? 'Updating...' : 'Update Password'}
                      </button>
                    </div>
                  </form>
                ) : forgotSent ? (
                  <div className="rounded-xl bg-[#00e676]/10 border border-[#00e676]/30 p-3.5 text-slate-200">
                    If <strong className="text-white">{forgotEmail}</strong> is registered with
                    Zentra Market, you can use Google Sign-In above for instant verified access or
                    contact support to reset your password.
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
                      Enter your registered email address to receive a 6-digit password reset code,
                      or use Google Sign-In.
                    </p>
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full h-11 rounded-xl border border-white/[0.1] bg-[#050709] focus:border-[#00e676] px-3.5 text-sm text-white focus:outline-none"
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
                        className="px-4 py-2 rounded-full border border-white/[0.1] text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={forgotLoading}
                        data-testid="forgot-password-continue-btn"
                        className="px-4 py-2 rounded-full bg-[#00e676] disabled:opacity-60 text-[#03150b] text-xs font-bold cursor-pointer"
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
