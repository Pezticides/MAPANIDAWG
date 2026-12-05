
/** Displays the signed-in user's profile and account actions. */
import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  Image,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';

import { campusLocations } from '../../data/campusLocations';

import {
  getCurrentProfile,
  LocalProfile,
  updateLocalProfileName,
  uploadProfilePicture,
  removeProfilePicture,
} from '../lib/localProfile';

import {
  getSavedLocationIds,
  removeSavedLocation as removeSavedLocationFromAccount,
} from '../lib/savedLocations';

const BLUE = '#1A73E8';

function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(part => part[0]?.toUpperCase() ?? '')
      .join('') || 'U'
  );
}

export default function ProfileScreen() {
  const [profile, setProfile] = useState<LocalProfile | null>(null);
  const [name, setName] = useState('');
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  // Load the authenticated profile and its bookmarks.
  const loadProfile = useCallback(async () => {
    try {
      setLoading(true);

      const current = await getCurrentProfile();

      // Profile screen requires an authenticated account.
      if (!current) {
        router.replace('/auth');
        return;
      }

      setProfile(current);
      setName(current.name);
      setAvatarUrl(current.avatarUrl ?? null);
      setImageFailed(false);

      // Use the shared bookmark system.
      // Guests use AsyncStorage; authenticated users use Supabase.
      const saved = await getSavedLocationIds();

      setSavedIds(saved);
    } catch (error) {
      console.error('Profile loading error:', error);

      Alert.alert(
        'Could not load profile',
        error instanceof Error
          ? error.message
          : 'Please go back and try again.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Refresh profile and bookmarks whenever this screen is focused.
  useFocusEffect(
    useCallback(() => {
      void loadProfile();
    }, [loadProfile])
  );

  // Update the authenticated user's profile name.
  async function saveProfile() {
    if (!profile) return;

    if (!name.trim()) {
      Alert.alert('Name required', 'Enter a name before saving.');
      return;
    }

    setSaving(true);

    try {
      const updated = await updateLocalProfileName(
        profile.email,
        name
      );

      setProfile(updated);
      setName(updated.name);

      Alert.alert(
        'Profile updated',
        'Your profile name has been updated successfully.'
      );
    } catch (error) {
      Alert.alert(
        'Could not save profile',
        error instanceof Error
          ? error.message
          : 'Please try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  // Pick a gallery image and preview it before upload.
  async function pickProfilePicture() {
    if (uploading) return;

    const permission =
      await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        'Permission required',
        'Allow photo library access to choose a profile picture.'
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });

    if (result.canceled || !result.assets?.[0]) return;

    const asset = result.assets[0];
    const size = asset.fileSize ?? 0;

    if (size > 5 * 1024 * 1024) {
      Alert.alert('Image too large', 'Choose an image smaller than 5 MB.');
      return;
    }

    setPendingImage(asset.uri);
    setImageFailed(false);
  }

  // Normalize to JPEG and upload the profile picture.
  async function saveProfilePicture() {
    if (!profile || !pendingImage || uploading) return;

    setUploading(true);

    try {
      const manipulated = await ImageManipulator.manipulateAsync(
        pendingImage,
        [{ resize: { width: 512 } }],
        {
          compress: 0.7,
          format: ImageManipulator.SaveFormat.JPEG,
          base64: true,
        }
      );

      if (!manipulated.base64) {
        throw new Error('Could not process the selected image.');
      }

      const updated = await uploadProfilePicture(
        profile.id,
        manipulated.base64
      );

      setProfile(updated);
      setPendingImage(null);
      setAvatarUrl(updated.avatarUrl ?? null);
      setImageFailed(false);

      Alert.alert(
        'Profile picture updated',
        'Your new profile picture has been saved.'
      );
    } catch (error) {
      Alert.alert(
        'Could not upload picture',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setUploading(false);
    }
  }

  // Remove the stored avatar and clear the preview.
  async function handleRemoveProfilePicture() {
    if (!profile || uploading) return;

    setUploading(true);

    try {
      const updated = await removeProfilePicture(profile.id);

      setProfile(updated);
      setPendingImage(null);
      setAvatarUrl(null);
      setImageFailed(false);

      Alert.alert(
        'Profile picture removed',
        'Your profile picture has been removed.'
      );
    } catch (error) {
      Alert.alert(
        'Could not remove picture',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setUploading(false);
    }
  }

  // Remove a bookmark from the correct storage destination.
  async function handleRemoveSavedLocation(id: string) {
    const previousIds = savedIds;

    // Optimistic UI update.
    setSavedIds(previousIds.filter(savedId => savedId !== id));

    try {
      const updated = await removeSavedLocationFromAccount(id);

      setSavedIds(updated);
    } catch (error) {
      // Restore the previous list if saving fails.
      setSavedIds(previousIds);

      Alert.alert(
        'Could not update saved places',
        error instanceof Error
          ? error.message
          : 'Please try again.'
      );
    }
  }

  if (loading || !profile) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={BLUE} />
        </View>
      </SafeAreaView>
    );
  }

  const savedPlaces = campusLocations.filter(place =>
    savedIds.includes(String(place.id))
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          style={styles.backButton}
          onPress={() => router.back()}
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={22} color="#24364B" />
        </Pressable>

        <Text style={styles.topTitle}>My Profile</Text>

        <View style={styles.topSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {/* Profile header */}
        <View style={styles.profileHero}>
          <View style={styles.avatar}>
            {!imageFailed && (pendingImage || avatarUrl) ? (
              <Image
                key={pendingImage || avatarUrl || ''}
                source={{ uri: pendingImage || avatarUrl || '' }}
                style={styles.avatarImage}
                resizeMode="cover"
                onLoad={() => console.log('PROFILE IMAGE LOADED')}
                onError={event =>
                  console.log('PROFILE IMAGE ERROR:', event.nativeEvent.error)
                }
              />
            ) : (
              <Text style={styles.avatarText}>
                {initials(profile.name)}
              </Text>
            )}
          </View>

          <View style={styles.avatarActions}>
            <Pressable
              style={styles.outlineButton}
              onPress={pickProfilePicture}
              disabled={uploading}
            >
              <Text style={styles.outlineButtonText}>
                {profile.avatarUrl || pendingImage
                  ? 'Replace Picture'
                  : 'Add Picture'}
              </Text>
            </Pressable>

            {pendingImage && (
              <Pressable
                style={styles.saveButton}
                onPress={saveProfilePicture}
                disabled={uploading}
              >
                {uploading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveButtonText}>Upload Picture</Text>
                )}
              </Pressable>
            )}

            {(pendingImage || profile.avatarUrl) && (
              <Pressable
                style={styles.outlineButton}
                onPress={handleRemoveProfilePicture}
                disabled={uploading}
              >
                <Text style={styles.outlineButtonText}>Remove Picture</Text>
              </Pressable>
            )}
          </View>

          <Text style={styles.profileName}>
            {profile.name}
          </Text>

          <Text style={styles.profileEmail}>
            {profile.email}
          </Text>

          <View style={styles.localBadge}>
            <Ionicons
              name="cloud-done-outline"
              size={14}
              color="#54708D"
            />
            <Text style={styles.localBadgeText}>
              Supabase account
            </Text>
          </View>
        </View>

        {/* Profile information */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            Profile information
          </Text>

          <Text style={styles.label}>Full name</Text>

          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Your name"
            placeholderTextColor="#94A0AE"
            autoCapitalize="words"
            style={styles.input}
            returnKeyType="done"
          />

          <Text style={styles.label}>Email address</Text>

          <View style={[styles.input, styles.readOnlyInput]}>
            <Text style={styles.readOnlyText}>
              {profile.email}
            </Text>

            <Ionicons
              name="lock-closed-outline"
              size={16}
              color="#9AA6B2"
            />
          </View>

          <Pressable
            style={[
              styles.saveButton,
              saving && styles.disabled,
            ]}
            onPress={saveProfile}
            disabled={saving}
          >
            <Ionicons
              name="checkmark-circle-outline"
              size={19}
              color="#FFFFFF"
            />

            <Text style={styles.saveButtonText}>
              {saving ? 'Saving…' : 'Save Changes'}
            </Text>
          </Pressable>
        </View>

        {/* Saved locations */}
        <View style={styles.section}>
          <View style={styles.sectionHeadingRow}>
            <Text style={styles.sectionTitle}>
              Saved locations
            </Text>

            <View style={styles.countBadge}>
              <Text style={styles.countText}>
                {savedPlaces.length}
              </Text>
            </View>
          </View>

          {savedPlaces.length === 0 ? (
            <View style={styles.emptySaved}>
              <Ionicons
                name="bookmark-outline"
                size={24}
                color="#9AA6B2"
              />

              <Text style={styles.emptyTitle}>
                No saved places yet
              </Text>

              <Text style={styles.emptyDescription}>
                Save a campus location from its map card and it
                will appear here.
              </Text>

              <Pressable
                style={styles.outlineButton}
                onPress={() => router.replace('/map')}
              >
                <Text style={styles.outlineButtonText}>
                  Open Campus Map
                </Text>
              </Pressable>
            </View>
          ) : (
            savedPlaces.map(place => (
              <View key={place.id} style={styles.savedRow}>
                <View style={styles.savedIcon}>
                  <Ionicons
                    name="location-outline"
                    size={20}
                    color={BLUE}
                  />
                </View>

                <View style={styles.savedInfo}>
                  <Text style={styles.savedName}>
                    {place.name}
                  </Text>

                  <Text style={styles.savedCategory}>
                    {place.category}
                  </Text>
                </View>

                <Pressable
                  onPress={() =>
                    handleRemoveSavedLocation(String(place.id))
                  }
                  accessibilityLabel={`Remove ${place.name} from saved places`}
                  style={styles.removeButton}
                >
                  <Ionicons
                    name="bookmark"
                    size={19}
                    color={BLUE}
                  />
                </Pressable>
              </View>
            ))
          )}
        </View>

        <Text style={styles.disclaimer}>
          Your profile is managed through your Supabase account.
          Saved locations are synchronized with your account when
          you are signed in.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#F4F7FB',
  },

  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  topBar: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 17,
    backgroundColor: '#FFFFFF',
  },

  backButton: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F1F4F8',
    alignItems: 'center',
    justifyContent: 'center',
  },

  topTitle: {
    color: '#172B4D',
    fontSize: 17,
    fontWeight: '900',
  },

  topSpacer: {
    width: 38,
  },

  content: {
    padding: 17,
    paddingBottom: 30,
  },

  profileHero: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    marginBottom: 16,
  },

  avatar: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },

  avatarText: {
    color: BLUE,
    fontSize: 27,
    fontWeight: '900',
  },

  avatarImage: {
    width: 76,
    height: 76,
    borderRadius: 38,
  },

  avatarActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 4,
  },

  profileName: {
    fontSize: 21,
    fontWeight: '900',
    color: '#172B4D',
  },

  profileEmail: {
    marginTop: 5,
    color: '#718096',
    fontSize: 13,
  },

  localBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: '#F0F5FA',
    marginTop: 13,
  },

  localBadgeText: {
    color: '#54708D',
    fontSize: 11,
    fontWeight: '700',
  },

  section: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 17,
    marginBottom: 16,
  },

  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#172B4D',
    marginBottom: 15,
  },

  label: {
    color: '#637287',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 7,
  },

  input: {
    minHeight: 49,
    borderWidth: 1,
    borderColor: '#E1E7EF',
    borderRadius: 12,
    paddingHorizontal: 13,
    color: '#172B4D',
    fontSize: 14,
    marginBottom: 14,
    justifyContent: 'center',
  },

  readOnlyInput: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F6F8FA',
  },

  readOnlyText: {
    color: '#7C8897',
    fontSize: 14,
  },

  saveButton: {
    minHeight: 48,
    borderRadius: 13,
    backgroundColor: BLUE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 3,
  },

  saveButtonText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
  },

  disabled: {
    opacity: 0.65,
  },

  sectionHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  countBadge: {
    minWidth: 27,
    height: 27,
    paddingHorizontal: 7,
    borderRadius: 14,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 15,
  },

  countText: {
    color: BLUE,
    fontWeight: '800',
    fontSize: 12,
  },

  emptySaved: {
    alignItems: 'center',
    paddingVertical: 16,
  },

  emptyTitle: {
    color: '#263746',
    fontWeight: '800',
    fontSize: 14,
    marginTop: 9,
  },

  emptyDescription: {
    color: '#7C8897',
    textAlign: 'center',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 5,
    marginBottom: 14,
  },

  outlineButton: {
    borderWidth: 1,
    borderColor: '#C9DAF5',
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },

  outlineButtonText: {
    color: BLUE,
    fontSize: 12,
    fontWeight: '800',
  },

  savedRow: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderTopWidth: 1,
    borderTopColor: '#F0F2F5',
    paddingVertical: 8,
  },

  savedIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },

  savedInfo: {
    flex: 1,
  },

  savedName: {
    color: '#263746',
    fontWeight: '700',
    fontSize: 13,
  },

  savedCategory: {
    color: '#8491A1',
    fontSize: 11,
    marginTop: 4,
  },

  removeButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },

  disclaimer: {
    color: '#8995A3',
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
    paddingHorizontal: 8,
    marginTop: 1,
  },
});
