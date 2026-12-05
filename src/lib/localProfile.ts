
/** Converts Supabase user/profile data into the shape consumed by app screens. */
import type { User } from '@supabase/supabase-js';
import { decode } from 'base64-arraybuffer';
import { supabase } from './supabase';

// Keep this interface compatible with your existing map/profile screens.
export type LocalProfile = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  avatarPath?: string | null;
  avatarUrl?: string | null;
};

const AVATAR_BUCKET = 'avatars';

// Generate a short-lived signed URL for a private avatar object.
async function createSignedAvatarUrl(path: string | null): Promise<string | null> {
  if (!path) return null;

  const { data, error } = await supabase.storage
    .from(AVATAR_BUCKET)
    .createSignedUrl(path, 60 * 60);

  if (error) {
    console.error('Could not sign avatar URL:', error);
    return null;
  }

  console.log('Signed URL generated:', !!data?.signedUrl);

  return data?.signedUrl ?? null;
}

// Get the currently authenticated Supabase profile.
// Guests receive null.
export async function getCurrentProfile(): Promise<LocalProfile | null> {
  const { data: authData, error: authError } =
    await supabase.auth.getUser();

  if (authError) {
    if (authError.message.toLowerCase().includes('session')) {
      return null;
    }

    throw authError;
  }

  const user = authData.user;

  if (!user) return null;

  // Read the user's public profile from the database.
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('full_name, created_at, avatar_path')
    .eq('id', user.id)
    .maybeSingle();

  if (error) throw error;

  const avatarPath = profile?.avatar_path ?? null;
  console.log('Avatar path:', avatarPath);
  console.log('Authenticated user:', user.id);

  return {
    id: user.id,
    name:
      profile?.full_name ||
      user.user_metadata?.full_name ||
      '',
    email: user.email || '',
    createdAt: profile?.created_at || user.created_at,
    avatarPath,
    avatarUrl: await createSignedAvatarUrl(avatarPath),
  };
}

// Upload a normalized JPEG avatar and persist its storage path.
export async function uploadProfilePicture(
  userId: string,
  base64Image: string
): Promise<LocalProfile> {
  const path = `${userId}/profile.jpg`;

  const imageArrayBuffer = decode(base64Image);

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, imageArrayBuffer, {
      contentType: 'image/jpeg',
      upsert: true,
    });

  if (uploadError) throw uploadError;
  console.log('Avatar uploaded to:', path);

  const { error: updateError } = await supabase
    .from('profiles')
    .update({ avatar_path: path })
    .eq('id', userId);

  if (updateError) {
    await supabase.storage.from(AVATAR_BUCKET).remove([path]);
    throw updateError;
  }

  const updated = await getCurrentProfile();

  if (!updated) {
    throw new Error('Could not reload your updated profile.');
  }

  return updated;
}

// Delete the avatar object and clear avatar_path on the profile.
export async function removeProfilePicture(userId: string): Promise<LocalProfile> {
  const { data: authData } = await supabase.auth.getUser();
  const currentPath = authData.user
    ? (
        await supabase
          .from('profiles')
          .select('avatar_path')
          .eq('id', userId)
          .maybeSingle()
      ).data?.avatar_path
    : null;

  const { error: updateError } = await supabase
    .from('profiles')
    .update({ avatar_path: null })
    .eq('id', userId);

  if (updateError) throw updateError;

  if (currentPath) {
    await supabase.storage.from(AVATAR_BUCKET).remove([currentPath]);
  }

  const updated = await getCurrentProfile();

  if (!updated) {
    throw new Error('Could not reload your updated profile.');
  }

  return updated;
}

export async function ensureProfileExists(user: User): Promise<void> {
  const { data: existingProfile, error: lookupError } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', user.id)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (existingProfile) return;

  const metadataName = user.user_metadata?.full_name;
  const fullName =
    typeof metadataName === 'string' && metadataName.trim()
      ? metadataName.trim()
      : user.email?.split('@')[0] || 'USTP User';

  const { error: insertError } = await supabase
    .from('profiles')
    .insert({ id: user.id, full_name: fullName });

  if (!insertError) return;

  if (insertError.code === '23505') {
    const { data: duplicateProfile, error: duplicateLookupError } =
      await supabase
        .from('profiles')
        .select('id')
        .eq('id', user.id)
        .maybeSingle();

    if (duplicateLookupError) throw duplicateLookupError;
    if (duplicateProfile) return;
  }

  throw insertError;
}

// Update the authenticated user's name.
export async function updateLocalProfileName(
  email: string,
  name: string
): Promise<LocalProfile> {
  const cleanName = name.trim();

  if (!cleanName) {
    throw new Error('Enter your name before saving.');
  }

  const { data: authData, error: authError } =
    await supabase.auth.getUser();

  if (authError) throw authError;

  const user = authData.user;

  if (!user || user.email?.toLowerCase() !== email.trim().toLowerCase()) {
    throw new Error('You must be signed in to update this profile.');
  }

  // Update the public profile table.
  const { error: profileError } = await supabase
    .from('profiles')
    .update({ full_name: cleanName })
    .eq('id', user.id);

  if (profileError) throw profileError;

  // Keep the Auth metadata name synchronized.
  const { error: metadataError } = await supabase.auth.updateUser({
    data: {
      full_name: cleanName,
    },
  });

  if (metadataError) throw metadataError;

  const updatedProfile = await getCurrentProfile();

  if (!updatedProfile) {
    throw new Error('Could not reload your updated profile.');
  }

  return updatedProfile;
}

// Sign out of the actual Supabase account.
export async function signOutLocalProfile(): Promise<void> {
  const { error } = await supabase.auth.signOut();

  if (error) throw error;
}

// Legacy functions are intentionally blocked.
// They must not create or authenticate accounts without passwords.
export async function createLocalProfile(
  _name: string,
  _email: string
): Promise<never> {
  throw new Error(
    'Local account creation is disabled. Use Supabase email and password registration.'
  );
}

export async function signInLocalProfile(
  _email: string
): Promise<null> {
  return null;
}

// Retained only for compatibility with older imports.
// Cloud bookmarks are now stored using the authenticated user ID.
export function getSavedLocationsKey(email: string): string {
  return `ustp_saved_locations_v1:${email.trim().toLowerCase()}`;
}
