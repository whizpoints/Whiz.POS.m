import { create } from 'zustand';
import { api, apiPost } from '../lib/api';

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  username?: string | null;
  role: string;
  outletId?: string | null;
  isActive?: boolean;
  mustChangePin?: boolean;
};

type SessionPayload = {
  token: string;
  user: SessionUser;
  business: any;
  outlet: any;
  location: any;
};

type AuthState = {
  token: string | null;
  user: SessionUser | null;
  business: any;
  outlet: any;
  location: any;
  ready: boolean;
  loading: boolean;
  error: string | null;
  init: () => Promise<void>;
  applySession: (payload: SessionPayload) => void;
  loginPassword: (identifier: string, password: string) => Promise<void>;
  loginPin: (pin: string) => Promise<void>;
  loginCard: (cardToken: string) => Promise<void>;
  setupCredentials: (newPin: string, newPassword: string, confirmPassword: string) => Promise<void>;
  refresh: () => Promise<void>;
  logout: () => void;
  isManager: () => boolean;
  isAdmin: () => boolean;
};

function readStored() {
  try {
    return localStorage.getItem('whizpos.token') || null;
  } catch {
    return null;
  }
}

function persist(payload: SessionPayload | null) {
  try {
    if (!payload) {
      localStorage.removeItem('whizpos.token');
      localStorage.removeItem('whizpos.session');
      return;
    }
    localStorage.setItem('whizpos.token', payload.token);
    localStorage.setItem(
      'whizpos.session',
      JSON.stringify({
        user: payload.user,
        business: payload.business,
        outlet: payload.outlet,
        location: payload.location,
      }),
    );
  } catch {}
}

function readSession() {
  try {
    const raw = localStorage.getItem('whizpos.session');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export const useAuth = create<AuthState>((set, get) => ({
  token: readStored(),
  user: readSession()?.user || null,
  business: readSession()?.business || null,
  outlet: readSession()?.outlet || null,
  location: readSession()?.location || null,
  ready: false,
  loading: false,
  error: null,

  init: async () => {
    const stored = readStored();
    if (!stored) {
      // Strict session: a fresh app launch always starts signed out.
      set({ ready: true, token: null, user: null, business: null, outlet: null, location: null });
      return;
    }
    try {
      const payload = await api<SessionPayload>('/api/auth/me');
      persist(payload);
      set({
        token: payload.token,
        user: payload.user,
        business: payload.business,
        outlet: payload.outlet,
        location: payload.location,
        ready: true,
        error: null,
      });
    } catch {
      persist(null);
      set({
        token: null,
        user: null,
        business: null,
        outlet: null,
        location: null,
        ready: true,
      });
    }
  },

  applySession: (payload) => {
    persist(payload);
    set({
      token: payload.token,
      user: payload.user,
      business: payload.business,
      outlet: payload.outlet,
      location: payload.location,
      error: null,
      loading: false,
    });
  },

  loginPassword: async (identifier, password) => {
    set({ loading: true, error: null });
    try {
      const payload = await apiPost<SessionPayload>('/api/auth/login', { identifier, password });
      get().applySession(payload);
    } catch (error: any) {
      set({ loading: false, error: error?.message || 'Could not sign in.' });
      throw error;
    }
  },

  loginPin: async (pin) => {
    set({ loading: true, error: null });
    try {
      const payload = await apiPost<SessionPayload>('/api/auth/pin-login', { pin });
      get().applySession(payload);
    } catch (error: any) {
      set({ loading: false, error: error?.message || 'Could not sign in.' });
      throw error;
    }
  },

  loginCard: async (cardToken) => {
    set({ loading: true, error: null });
    try {
      const payload = await apiPost<SessionPayload>('/api/auth/card-login', { cardToken });
      get().applySession(payload);
    } catch (error: any) {
      set({ loading: false, error: error?.message || 'Could not sign in.' });
      throw error;
    }
  },

  refresh: async () => {
    try {
      const payload = await api<SessionPayload>('/api/auth/me');
      get().applySession(payload);
    } catch {}
  },

  setupCredentials: async (newPin, newPassword, confirmPassword) => {
    const payload = await apiPost<SessionPayload>('/api/auth/setup-credentials', {
      newPin,
      newPassword,
      confirmPassword,
    });
    get().applySession(payload);
  },

  logout: () => {
    persist(null);
    set({
      token: null,
      user: null,
      business: null,
      outlet: null,
      location: null,
      error: null,
    });
    api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  },

  isManager: () => {
    const role = String(get().user?.role || '').toUpperCase();
    return ['ADMIN', 'MANAGER', 'SUPERVISOR'].includes(role);
  },

  isAdmin: () => String(get().user?.role || '').toUpperCase() === 'ADMIN',
}));
