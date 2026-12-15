import { supabase, hasSupabaseConfig } from "./supabase";
import { hasFirebaseConfig } from "./firebase";
import {
  bootstrapDirectivoAccessFirebase,
  completeGoogleRedirectIfAny,
  formatCloudUserIdentifier,
  normalizeCloudLoginIdentifier,
  PRESET_CLOUD_TEAM_USERS,
  PRIMARY_CLOUD_ADMIN_EMAIL,
  sendPasswordResetFirebase,
  signInWithEmailFirebase,
  signInWithGoogleFirebase,
  signOutFirebase,
  subscribeFirebaseAuth,
  updatePasswordFirebase,
  waitForFirebaseUser,
} from "./firebase-db";

export {
  formatCloudUserIdentifier,
  normalizeCloudLoginIdentifier,
  PRESET_CLOUD_TEAM_USERS,
  PRIMARY_CLOUD_ADMIN_EMAIL,
};

export function isFirebaseCloud(): boolean {
  return hasFirebaseConfig();
}

export function isCloudSyncEnabled(): boolean {
  return hasFirebaseConfig() || hasSupabaseConfig();
}

export async function getUnifiedAuthUser(): Promise<{ id: string; email: string } | null> {
  if (hasFirebaseConfig()) {
    const u = await waitForFirebaseUser();
    if (!u) return null;
    return { id: u.uid, email: u.email ?? "" };
  }
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  return { id: data.user.id, email: data.user.email ?? "" };
}

export function subscribeUnifiedAuth(
  cb: (
    event: "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED",
    user: { id: string; email: string } | null,
  ) => void,
): () => void {
  if (hasFirebaseConfig()) {
    let first = true;
    let prevUid: string | null = null;
    return subscribeFirebaseAuth((user) => {
      const uid = user?.uid ?? null;
      if (first) {
        first = false;
        prevUid = uid;
        if (uid && user) cb("SIGNED_IN", { id: uid, email: user.email ?? "" });
        return;
      }
      if (uid && uid !== prevUid && user) {
        prevUid = uid;
        cb("SIGNED_IN", { id: uid, email: user.email ?? "" });
      } else if (!uid && prevUid) {
        prevUid = null;
        cb("SIGNED_OUT", null);
      }
    });
  }

  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
      cb(event, session?.user ? { id: session.user.id, email: session.user.email ?? "" } : null);
    }
  });
  return () => data.subscription.unsubscribe();
}

export async function signInUnifiedGoogle() {
  return signInWithGoogleFirebase();
}

export async function signInUnifiedEmail(email: string, password: string) {
  if (hasFirebaseConfig()) {
    return signInWithEmailFirebase(email, password);
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session?.user ?? null;
}

export async function bootstrapDirectivoAccessUnified(email: string, password: string) {
  return bootstrapDirectivoAccessFirebase(email, password);
}

export async function updateUnifiedPassword(newPassword: string) {
  if (hasFirebaseConfig()) {
    await updatePasswordFirebase(newPassword);
    return;
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export async function resetUnifiedPassword(email: string) {
  if (hasFirebaseConfig()) {
    await sendPasswordResetFirebase(email);
    return;
  }
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (error) throw error;
}

export async function completeUnifiedRedirectSignIn() {
  if (hasFirebaseConfig()) {
    return completeGoogleRedirectIfAny();
  }
  return null;
}

export async function signOutUnified() {
  if (hasFirebaseConfig()) {
    await signOutFirebase();
    return;
  }
  await supabase.auth.signOut();
}
