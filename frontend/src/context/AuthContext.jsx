import { createContext, useContext, useState, useCallback, useEffect } from "react";
import api from "../api/client";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem("user")); } catch { return null; }
  });
  const [authReady, setAuthReady] = useState(false);

  // On mount: re-fetch /auth/me so is_admin and profile fields are always current.
  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) { setAuthReady(true); return; }
    api.get("/auth/me")
      .then(({ data }) => {
        localStorage.setItem("user", JSON.stringify(data));
        setUser(data);
      })
      .catch(() => {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        setUser(null);
      })
      .finally(() => setAuthReady(true));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const _persist = (userData) => {
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
  };

  // Password-only login — no OTP
  const loginDirect = useCallback(async (email, password) => {
    const { data } = await api.post("/auth/login/direct", { email, password });
    localStorage.setItem("token", data.access_token);
    _persist(data.user);
    return data.user;
  }, []);

  // Step 1 — send OTP via email only (no password); returns otp_token
  const loginOtpSend = useCallback(async (email) => {
    const { data } = await api.post("/auth/login/otp/send", { email });
    return data; // { otp_token, message }
  }, []);

  // Step 1 — send OTP; returns otp_token to pass into loginVerify
  const loginRequest = useCallback(async (email, password) => {
    const { data } = await api.post("/auth/login/request", { email, password });
    return data; // { otp_token, message }
  }, []);

  // Step 2 — verify OTP and get the real JWT
  const loginVerify = useCallback(async (otpToken, otpCode) => {
    const { data } = await api.post("/auth/login/verify", {
      otp_token: otpToken,
      otp_code: otpCode,
    });
    localStorage.setItem("token", data.access_token);
    _persist(data.user);
    return data.user;
  }, []);

  // Step 1 — validate signup data, send OTP; returns otp_token
  const signupRequest = useCallback(async (username, email, password) => {
    const { data } = await api.post("/auth/signup/request", { username, email, password });
    return data; // { otp_token, message }
  }, []);

  // Step 2 — verify OTP and create account
  const signupVerify = useCallback(async (otpToken, otpCode) => {
    const { data } = await api.post("/auth/signup/verify", {
      otp_token: otpToken,
      otp_code: otpCode,
    });
    localStorage.setItem("token", data.access_token);
    _persist(data.user);
    return data.user;
  }, []);

  // Resend OTP for current pending session
  const resendOtp = useCallback(async (otpToken) => {
    const { data } = await api.post("/auth/otp/resend", { otp_token: otpToken });
    return data; // { otp_token (new), message }
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
  }, []);

  const updateUser = useCallback((patch) => {
    setUser(prev => {
      const updated = { ...prev, ...patch };
      localStorage.setItem("user", JSON.stringify(updated));
      return updated;
    });
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const { data } = await api.get("/auth/me");
      _persist(data);
    } catch { /* ignore */ }
  }, []);

  return (
    <AuthContext.Provider value={{
      user, authReady,
      loginDirect, loginOtpSend, loginRequest, loginVerify,
      signupRequest, signupVerify,
      resendOtp, logout,
      updateUser, refreshUser,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
