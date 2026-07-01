import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import toast from "react-hot-toast";
import {
  FileText, Sparkles, Lock, Mail, User, Eye, EyeOff,
  ShieldCheck, RefreshCw, ArrowLeft, KeyRound, MessageSquare,
} from "lucide-react";

// ─── OTP input — 6 individual boxes ──────────────────────────────────────────

function OtpInput({ value, onChange, disabled }) {
  const refs = Array.from({ length: 6 }, () => useRef(null));

  const handleChange = (i, e) => {
    const ch = e.target.value.replace(/\D/g, "").slice(-1);
    const arr = value.split("");
    arr[i] = ch;
    onChange(arr.join(""));
    if (ch && i < 5) refs[i + 1].current?.focus();
  };

  const handleKeyDown = (i, e) => {
    if (e.key === "Backspace" && !value[i] && i > 0) refs[i - 1].current?.focus();
    if (e.key === "ArrowLeft"  && i > 0) refs[i - 1].current?.focus();
    if (e.key === "ArrowRight" && i < 5) refs[i + 1].current?.focus();
  };

  const handlePaste = (e) => {
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (pasted) {
      onChange(pasted.padEnd(6, "").slice(0, 6));
      refs[Math.min(pasted.length, 5)].current?.focus();
      e.preventDefault();
    }
  };

  return (
    <div className="flex gap-3 justify-center">
      {refs.map((ref, i) => (
        <input
          key={i}
          ref={ref}
          type="text"
          inputMode="numeric"
          maxLength={1}
          value={value[i] || ""}
          onChange={e => handleChange(i, e)}
          onKeyDown={e => handleKeyDown(i, e)}
          onPaste={handlePaste}
          disabled={disabled}
          className={`w-12 h-14 text-center text-xl font-bold border-2 rounded-2xl focus:outline-none transition-all ${
            value[i]
              ? "border-indigo-500 bg-indigo-50 text-indigo-700"
              : "border-gray-200 text-gray-900 focus:border-indigo-400"
          } disabled:opacity-50`}
        />
      ))}
    </div>
  );
}

// ─── Shared input ─────────────────────────────────────────────────────────────

function InputField({ icon, ...props }) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">{icon}</span>
      <input
        {...props}
        className="w-full pl-10 pr-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent text-gray-800 placeholder-gray-400 text-sm transition"
      />
    </div>
  );
}

// ─── Left branding panel ──────────────────────────────────────────────────────

function BrandPanel() {
  return (
    <div className="hidden lg:flex flex-col justify-center items-center w-1/2 px-16 text-white">
      <div className="mb-8 p-4 bg-white/10 rounded-2xl backdrop-blur">
        <FileText className="w-12 h-12 text-indigo-200" />
      </div>
      <h1 className="text-5xl font-bold mb-4 leading-tight">Doc AI Workspace</h1>
      <p className="text-indigo-200 text-xl text-center max-w-md leading-relaxed">
        Upload any document — PDF, Word, Excel, PowerPoint — and chat with it using AI-powered RAG.
      </p>
      <div className="mt-12 space-y-4 w-full max-w-sm">
        {[
          { icon: "📄", text: "Extract text, tables, code & images" },
          { icon: "🧠", text: "Semantic search with ChromaDB" },
          { icon: "🔐", text: "OTP-secured authentication" },
        ].map(f => (
          <div key={f.text} className="flex items-center gap-3 bg-white/10 rounded-xl px-4 py-3 backdrop-blur">
            <span className="text-2xl">{f.icon}</span>
            <span className="text-indigo-100">{f.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Login method selector ────────────────────────────────────────────────────

function MethodSelector({ value, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-2 mb-6">
      <button
        type="button"
        onClick={() => onChange("password")}
        className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 text-sm font-medium transition-all ${
          value === "password"
            ? "border-indigo-500 bg-indigo-50 text-indigo-700"
            : "border-gray-200 text-gray-500 hover:border-gray-300"
        }`}
      >
        <KeyRound size={18} />
        <span>Password</span>
        <span className="text-[10px] font-normal opacity-70">Sign in instantly</span>
      </button>
      <button
        type="button"
        onClick={() => onChange("otp")}
        className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 text-sm font-medium transition-all ${
          value === "otp"
            ? "border-indigo-500 bg-indigo-50 text-indigo-700"
            : "border-gray-200 text-gray-500 hover:border-gray-300"
        }`}
      >
        <MessageSquare size={18} />
        <span>Email OTP</span>
        <span className="text-[10px] font-normal opacity-70">Verification code</span>
      </button>
    </div>
  );
}

// ─── Main AuthPage ────────────────────────────────────────────────────────────

export default function AuthPage() {
  const { loginDirect, loginOtpSend, loginRequest, loginVerify, signupRequest, signupVerify, resendOtp } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode]           = useState("login");      // "login" | "signup"
  const [loginMethod, setLoginMethod] = useState("password"); // "password" | "otp"  (login only)
  const [step, setStep]           = useState("form");       // "form" | "otp"
  const [showPwd, setShowPwd]     = useState(false);
  const [loading, setLoading]     = useState(false);
  const [resending, setResending] = useState(false);
  const [otpToken, setOtpToken]   = useState("");
  const [otpCode, setOtpCode]     = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);
  const [form, setForm]           = useState({ username: "", email: "", password: "" });

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown(v => v - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  const switchMode = (m) => {
    setMode(m);
    setStep("form");
    setOtpCode("");
    setOtpToken("");
    setLoginMethod("password");
  };

  // ── Login: password method (direct, no OTP) ───────────────────────────────
  const handleDirectLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await loginDirect(form.email, form.password);
      toast.success("Welcome back!");
      navigate("/");
    } catch (err) {
      toast.error(err.response?.data?.detail || "Invalid email or password");
    } finally {
      setLoading(false);
    }
  };

  // ── Step 1: submit form → request OTP (login-otp or signup) ──────────────
  const handleFormSubmit = async (e) => {
    e.preventDefault();
    if (mode === "login" && loginMethod === "password") {
      return handleDirectLogin(e);
    }
    setLoading(true);
    try {
      let result;
      if (mode === "login") {
        // OTP method: email only, no password
        result = await loginOtpSend(form.email);
      } else {
        result = await signupRequest(form.username, form.email, form.password);
      }
      setOtpToken(result.otp_token);
      setStep("otp");
      setResendCooldown(60);
      toast.success(result.message);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  // ── Step 2: verify OTP ────────────────────────────────────────────────────
  const handleOtpSubmit = async (e) => {
    e?.preventDefault();
    if (otpCode.length !== 6) { toast.error("Enter the 6-digit code"); return; }
    setLoading(true);
    try {
      if (mode === "login") {
        await loginVerify(otpToken, otpCode);
        toast.success("Welcome back!");
      } else {
        await signupVerify(otpToken, otpCode);
        toast.success("Account created!");
      }
      navigate("/");
    } catch (err) {
      toast.error(err.response?.data?.detail || "Verification failed");
      setOtpCode("");
    } finally {
      setLoading(false);
    }
  };

  // Auto-submit when all 6 digits filled
  useEffect(() => {
    if (step === "otp" && otpCode.length === 6) handleOtpSubmit();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otpCode]);

  const handleResend = async () => {
    if (resendCooldown > 0) return;
    setResending(true);
    try {
      const result = await resendOtp(otpToken);
      setOtpToken(result.otp_token);
      setOtpCode("");
      setResendCooldown(60);
      toast.success("New code sent to your email");
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to resend OTP");
    } finally {
      setResending(false);
    }
  };

  const submitLabel = () => {
    if (mode === "login") {
      return loginMethod === "password" ? "Sign In" : "Send Verification Code";
    }
    return "Send Verification Code";
  };

  return (
    <div className="min-h-screen flex bg-gradient-to-br from-indigo-900 via-indigo-800 to-purple-900">
      <BrandPanel />

      {/* Right panel */}
      <div className="flex flex-col justify-center items-center w-full lg:w-1/2 px-6">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl p-10">

          {/* Mobile logo */}
          <div className="flex items-center gap-2 mb-8 lg:hidden">
            <FileText className="w-7 h-7 text-indigo-600" />
            <span className="text-2xl font-bold text-indigo-800">Doc AI</span>
          </div>

          {/* ── OTP step ── */}
          {step === "otp" ? (
            <>
              <button
                onClick={() => { setStep("form"); setOtpCode(""); }}
                className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-6 transition"
              >
                <ArrowLeft size={15} /> Back
              </button>

              <div className="flex justify-center mb-5">
                <div className="w-16 h-16 rounded-2xl bg-indigo-100 flex items-center justify-center">
                  <ShieldCheck size={32} className="text-indigo-600" />
                </div>
              </div>

              <h2 className="text-2xl font-bold text-gray-900 text-center mb-2">Check your email</h2>
              <p className="text-sm text-gray-500 text-center mb-2">
                We sent a 6-digit code to
              </p>
              <p className="text-sm font-semibold text-indigo-600 text-center mb-8 truncate">
                {form.email}
              </p>

              <form onSubmit={handleOtpSubmit} className="space-y-6">
                <OtpInput value={otpCode} onChange={setOtpCode} disabled={loading} />

                <button
                  type="submit"
                  disabled={loading || otpCode.length !== 6}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition flex items-center justify-center gap-2"
                >
                  {loading
                    ? <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    : <ShieldCheck size={16} />
                  }
                  Verify Code
                </button>
              </form>

              <div className="mt-6 text-center">
                <p className="text-sm text-gray-500 mb-2">Didn't receive the code?</p>
                <button
                  onClick={handleResend}
                  disabled={resendCooldown > 0 || resending}
                  className="flex items-center gap-1.5 mx-auto text-sm font-medium text-indigo-600 hover:text-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
                >
                  <RefreshCw size={14} className={resending ? "animate-spin" : ""} />
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend code"}
                </button>
              </div>

              <p className="text-xs text-gray-400 text-center mt-4">
                Code expires in 10 minutes · 3 attempts allowed
              </p>
            </>
          ) : (
            /* ── Form step ── */
            <>
              <h2 className="text-2xl font-bold text-gray-900 mb-1">
                {mode === "login" ? "Sign in" : "Create account"}
              </h2>
              <p className="text-gray-500 mb-6 text-sm">
                {mode === "login"
                  ? "Choose how you want to sign in."
                  : "Fill in your details and we'll verify your email with a code."}
              </p>

              {/* Method selector — login only */}
              {mode === "login" && (
                <MethodSelector value={loginMethod} onChange={setLoginMethod} />
              )}

              <form onSubmit={handleFormSubmit} className="space-y-4">
                {mode === "signup" && (
                  <InputField
                    icon={<User className="w-4 h-4" />}
                    placeholder="Username"
                    value={form.username}
                    onChange={set("username")}
                    required
                    minLength={3}
                  />
                )}
                <InputField
                  icon={<Mail className="w-4 h-4" />}
                  type="email"
                  placeholder="Email address"
                  value={form.email}
                  onChange={set("email")}
                  required
                />

                {/* Password field — always for signup; for login only when method=password */}
                {(mode === "signup" || loginMethod === "password") && (
                  <div className="relative">
                    <InputField
                      icon={<Lock className="w-4 h-4" />}
                      type={showPwd ? "text" : "password"}
                      placeholder="Password"
                      value={form.password}
                      onChange={set("password")}
                      required
                      minLength={6}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd(v => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                )}

                {/* OTP method hint */}
                {mode === "login" && loginMethod === "otp" && (
                  <div className="flex items-start gap-2 bg-indigo-50 border border-indigo-100 rounded-xl px-4 py-3 text-xs text-indigo-600">
                    <ShieldCheck size={14} className="flex-shrink-0 mt-0.5" />
                    <span>Enter your email and we'll send a 6-digit code. No password needed.</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-semibold py-3 rounded-xl transition flex items-center justify-center gap-2 mt-2"
                >
                  {loading
                    ? <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    : loginMethod === "password" && mode === "login"
                    ? <KeyRound className="w-4 h-4" />
                    : <Sparkles className="w-4 h-4" />
                  }
                  {submitLabel()}
                </button>
              </form>

              <div className="mt-6 text-center text-sm text-gray-500">
                {mode === "login" ? (
                  <>
                    Don't have an account?{" "}
                    <button onClick={() => switchMode("signup")} className="text-indigo-600 font-semibold hover:underline">
                      Sign up
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{" "}
                    <button onClick={() => switchMode("login")} className="text-indigo-600 font-semibold hover:underline">
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
