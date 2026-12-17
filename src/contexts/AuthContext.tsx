import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { UserProfile, UserRole, UserRoleType } from '../types/database';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  roles: UserRole[];
  loading: boolean;
  permissionError: string | null;
  isSuperAdmin: boolean;
  canAccessAdmin: boolean;
  canAccessHandler: boolean;
  hasTournamentAccess: (tournamentId: string, allowedRoles?: UserRoleType[]) => boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ error: string | null; message?: string }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<UserRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const loadUserProfileAndRoles = useCallback(async (authUser: User | null) => {
    if (!authUser) {
      setProfile(null);
      setRoles([]);
      setLoading(false);
      return;
    }

    try {
      const { data: profileData, error: profErr } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('auth_user_id', authUser.id)
        .maybeSingle();

      if (profErr) {
        if (profErr.code === '42501') {
          setPermissionError(profErr.message);
        }
        setProfile(null);
        setRoles([]);
        setLoading(false);
        return;
      }

      let activeProfile = profileData as UserProfile | null;

      // Auto-create profile row on first sign-in if missing
      if (!activeProfile) {
        const fullName =
          (authUser.user_metadata?.full_name as string | undefined) ||
          authUser.email?.split('@')[0] ||
          'Tournament Staff';

        const { data: inserted, error: insErr } = await supabase
          .from('user_profiles')
          .insert({
            auth_user_id: authUser.id,
            full_name: fullName,
            email: (authUser.email ?? '').toLowerCase(),
            account_status: 'Active',
          })
          .select('*')
          .single();

        if (!insErr && inserted) {
          activeProfile = inserted as UserProfile;
        }
      }

      setProfile(activeProfile);

      if (activeProfile) {
        const { data: rolesData } = await supabase
          .from('user_roles')
          .select('*')
          .eq('user_id', activeProfile.id)
          .is('revoked_at', null);

        let userRoles = (rolesData as UserRole[]) ?? [];

        // Bootstrap the very first Super Admin if no Super Admin exists in user_roles yet
        if (!userRoles.some((r) => r.role === 'Super Admin')) {
          try {
            const { data: existingSupers } = await supabase
              .from('user_roles')
              .select('id')
              .eq('role', 'Super Admin')
              .is('revoked_at', null)
              .limit(1);
            if (Array.isArray(existingSupers) && existingSupers.length === 0) {
              const { data: createdRole } = await supabase
                .from('user_roles')
                .insert({
                  user_id: activeProfile.id,
                  role: 'Super Admin',
                  tournament_id: null,
                  assigned_by: activeProfile.id,
                })
                .select('*')
                .single();
              if (createdRole) {
                userRoles = [...userRoles, createdRole as UserRole];
              }
            }
          } catch {
            // Non-blocking if RLS prevents reading all user_roles
          }
        }

        setRoles(userRoles);
      } else {
        setRoles([]);
      }
      setPermissionError(null);
    } catch {
      setProfile(null);
      setRoles([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setUser(data.session?.user ?? null);
      loadUserProfileAndRoles(data.session?.user ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      loadUserProfileAndRoles(nextSession?.user ?? null);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadUserProfileAndRoles]);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? error.message : null };
  };

  const signUp = async (email: string, password: string, fullName: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName } },
    });
    if (error) return { error: error.message };
    if (data.user && !data.session) {
      return {
        error: null,
        message: 'Check your email inbox to confirm your account before signing in.',
      };
    }
    return { error: null };
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setRoles([]);
  };

  const refreshProfile = async () => {
    await loadUserProfileAndRoles(user);
  };

  const isSuperAdmin = roles.some((r) => r.role === 'Super Admin' && !r.revoked_at);
  const canAccessAdmin = isSuperAdmin;
  const canAccessHandler =
    isSuperAdmin ||
    roles.some(
      (r) =>
        !r.revoked_at &&
        ['Tournament Handler', 'Match Control', 'Head Umpire'].includes(r.role)
    );

  const hasTournamentAccess = useCallback(
    (tournamentId: string, allowedRoles?: UserRoleType[]) => {
      if (isSuperAdmin) return true;
      return roles.some((r) => {
        if (r.revoked_at) return false;
        if (r.tournament_id !== tournamentId) return false;
        if (allowedRoles && !allowedRoles.includes(r.role)) return false;
        return true;
      });
    },
    [isSuperAdmin, roles]
  );

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        roles,
        loading,
        permissionError,
        isSuperAdmin,
        canAccessAdmin,
        canAccessHandler,
        hasTournamentAccess,
        signIn,
        signUp,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
