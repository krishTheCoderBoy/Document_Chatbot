import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import toast from "react-hot-toast";
import { FileText, Sparkles, Lock, Mail, User, Eye, EyeOff } from "lucide-react";

export default function AuthPage() {
  const [mode, setMode]         = useState("login"); // "login" | "signup"
  const [showPwd, setShowPwd]   = useState(false);
  const [loading, setLoading]   = useState(false);
  const [form, setForm]         = useState({ username: "", email: "", password: "" });
  const { login, signup }       = useAuth();
  const navigate                = useNavigate();

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === "login") {
        await login(form.email, form.password);
        toast.success("Welcome back!");
      } else {
        await signup(form.username, form.email, form.password);
        toast.success("Account created!");
      }
      navigate("/");
    } catch (err) {
      const msg = err.response?.data?.detail || "Something went wrong";
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex bg-gradient-to-br from-brand-900 via-brand-800 to-indigo-900">
      {/* Left panel */}
      <div className="hidden lg:flex flex-col justify-center items-center w-1/2 px-16 text-white">
        <div className="mb-8 p-4 bg-white/10 rounded-2xl backdrop-blur">
          <FileText className="w-12 h-12 text-brand-200" />
        </div>
        <h1 className="text-5xl font-bold mb-4 leading-tight">
          DocRAG
        </h1>
        <p className="text-brand-200 text-xl text-center max-w-md leading-relaxed">
          Upload any document — PDF, Word, Excel, PowerPoint, images — and chat with it using AI-powered RAG.
        </p>
        <div className="mt-12 space-y-4 w-full max-w-sm">
          {[
            { icon: "📄", text: "Extract text, tables, code & images" },
            { icon: "🧠", text: "Semantic search with ChromaDB" },
            { icon: "💬", text: "Pinpoint answers with source citations" },
          ].map((f) => (
            <div key={f.text} className="flex items-center gap-3 bg-white/10 rounded-xl px-4 py-3 backdrop-blur">
              <span className="text-2xl">{f.icon}</span>
              <span className="text-brand-100">{f.text}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Right panel — form */}
      <div className="flex flex-col justify-center items-center w-full lg:w-1/2 px-6">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl p-10 animate-slide-up">
          {/* Logo mobile */}
          <div className="flex items-center gap-2 mb-8 lg:hidden">
            <FileText className="w-7 h-7 text-brand-600" />
            <span className="text-2xl font-bold text-brand-800">DocRAG</span>
          </div>

          <h2 className="text-2xl font-bold text-gray-900 mb-1">
            {mode === "login" ? "Sign in" : "Create account"}
          </h2>
          <p className="text-gray-500 mb-8 text-sm">
            {mode === "login"
              ? "Welcome back! Enter your credentials."
              : "Join DocRAG and start chatting with your documents."}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "signup" && (
              <InputField
                icon={<User className="w-4 h-4" />}
                placeholder="Username"
                value={form.username}
                onChange={set("username")}
                required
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
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              >
                {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-semibold py-3 rounded-xl transition-all duration-200 flex items-center justify-center gap-2 mt-2"
            >
              {loading ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {mode === "login" ? "Sign In" : "Create Account"}
            </button>
          </form>

          <div className="mt-6 text-center text-sm text-gray-500">
            {mode === "login" ? (
              <>
                Don't have an account?{" "}
                <button onClick={() => setMode("signup")} className="text-brand-600 font-semibold hover:underline">
                  Sign up
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button onClick={() => setMode("login")} className="text-brand-600 font-semibold hover:underline">
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function InputField({ icon, ...props }) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">{icon}</span>
      <input
        {...props}
        className="w-full pl-10 pr-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-400 focus:border-transparent text-gray-800 placeholder-gray-400 text-sm transition"
      />
    </div>
  );
}
