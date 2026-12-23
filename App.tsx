import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { Session } from '@supabase/supabase-js';
import { deleteSharedPhoto, listSharedPhotos, SharedPhoto, uploadSharedPhoto } from './src/lib/shared-photos';
import { supabase } from './src/lib/supabase';

type PairDetails = {
  coupleId: string;
  partnerId: string | null;
  inviteCode: string;
};

type AuthMode = 'sign-in' | 'sign-up';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [pair, setPair] = useState<PairDetails | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [messageIsError, setMessageIsError] = useState(false);
  const [photos, setPhotos] = useState<SharedPhoto[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const sendingPing = useRef(false);
  const initialLinkHandled = useRef(false);

  const showMessage = (text: string, isError = false) => {
    setMessage(text);
    setMessageIsError(isError);
  };

  useEffect(() => {
    if (!supabase) {
      setReady(true);
      return;
    }

    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) setPair(null);
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) showMessage(error.message, true);
      setSession(data.session);
      setReady(true);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const loadPair = useCallback(async (userId: string): Promise<PairDetails | null> => {
    if (!supabase) return null;

    const { data: membership, error: membershipError } = await supabase
      .from('couple_members')
      .select('couple_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (membershipError) throw membershipError;
    if (!membership) {
      setPair(null);
      return null;
    }

    const [{ data: members, error: membersError }, { data: couple, error: coupleError }] =
      await Promise.all([
        supabase
          .from('couple_members')
          .select('user_id')
          .eq('couple_id', membership.couple_id),
        supabase
          .from('couples')
          .select('invite_code')
          .eq('id', membership.couple_id)
          .single(),
      ]);

    if (membersError) throw membersError;
    if (coupleError) throw coupleError;

    const details = {
      coupleId: membership.couple_id,
      partnerId: members.find((member) => member.user_id !== userId)?.user_id ?? null,
      inviteCode: couple.invite_code,
    };
    setPair(details);
    return details;
  }, []);

  const loadPhotos = useCallback(async () => {
    if (!session || !pair?.partnerId) {
      setPhotos([]);
      return;
    }

    setPhotosLoading(true);
    try {
      const nextPhotos = await listSharedPhotos(pair.coupleId, [
        session.user.id,
        pair.partnerId,
      ]);
      setPhotos(nextPhotos);
    } finally {
      setPhotosLoading(false);
    }
  }, [pair, session]);

  useEffect(() => {
    if (!session) {
      setPair(null);
      return;
    }

    let active = true;
    loadPair(session.user.id).catch((error: unknown) => {
      if (active) showMessage(getErrorMessage(error), true);
    });

    return () => {
      active = false;
    };
  }, [loadPair, session]);

  useEffect(() => {
    if (!session || !pair?.partnerId) {
      setPhotos([]);
      return;
    }

    loadPhotos().catch((error: unknown) => {
      showMessage(getErrorMessage(error), true);
    });
  }, [loadPhotos, pair, session]);

  useEffect(() => {
    if (!supabase || !session || !pair) return;
    const client = supabase;

    const channel = client
      .channel(`pair-${pair.coupleId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'pings',
          filter: `couple_id=eq.${pair.coupleId}`,
        },
        (payload) => {
          const ping = payload.new as { receiver_id: string; sender_id: string };
          if (ping.receiver_id === session.user.id) {
            showMessage('Your partner is thinking of you.');
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'couple_members',
          filter: `couple_id=eq.${pair.coupleId}`,
        },
        () => {
          loadPair(session.user.id).catch((error: unknown) => {
            showMessage(getErrorMessage(error), true);
          });
        },
      )
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }, [loadPair, pair, session]);

  async function submitAuth() {
    if (!supabase) return;
    if (!email.trim() || !password) {
      showMessage('Enter your email and password.', true);
      return;
    }
    if (authMode === 'sign-up' && password.length < 8) {
      showMessage('Use a password with at least 8 characters.', true);
      return;
    }

    setBusy(true);
    showMessage('');
    try {
      if (authMode === 'sign-up') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options:
            Platform.OS === 'web'
              ? { emailRedirectTo: `${window.location.origin}${window.location.pathname}` }
              : undefined,
        });
        if (error) throw error;
        if (!data.session) {
          showMessage('Check your email to confirm your account, then sign in.');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
      }
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      setBusy(false);
    }
  }

  async function createPair() {
    if (!supabase || !session) return;
    setBusy(true);
    showMessage('');
    try {
      const code = Array.from(Crypto.getRandomBytes(8))
        .map((byte) => INVITE_ALPHABET[byte % INVITE_ALPHABET.length])
        .join('');
      const { error } = await supabase.rpc('create_couple', { p_invite_code: code });
      if (error) throw error;
      await loadPair(session.user.id);
      showMessage('Pair created. Share this invite code with your partner.');
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      setBusy(false);
    }
  }

  async function joinPair() {
    if (!supabase || !session) return;
    const code = inviteCode.trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) {
      showMessage('Enter the 8-character invite code.', true);
      return;
    }

    setBusy(true);
    showMessage('');
    try {
      const { error } = await supabase.rpc('join_couple', { p_invite_code: code });
      if (error) throw error;
      await loadPair(session.user.id);
      setInviteCode('');
      showMessage('You’re paired! Send your first ping.');
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      setBusy(false);
    }
  }

  const sendPing = useCallback(async () => {
    if (sendingPing.current) return;
    if (!supabase || !session || !pair?.partnerId) {
      showMessage('Your partner needs to join your pair first.', true);
      return;
    }

    sendingPing.current = true;
    setBusy(true);
    showMessage('');
    try {
      const { data: ping, error } = await supabase
        .from('pings')
        .insert({
          couple_id: pair.coupleId,
          sender_id: session.user.id,
          receiver_id: pair.partnerId,
        })
        .select('id')
        .single();
      if (error) throw error;

      const { data, error: notificationError } = await supabase.functions.invoke('notify-ping', {
        body: { ping_id: ping.id },
      });
      if (notificationError) {
        showMessage(`Ping saved, but notification could not be sent: ${notificationError.message}`, true);
      } else if (!data?.accepted) {
        showMessage(data?.reason ?? 'Ping saved, but push notification could not be queued.', true);
      } else {
        showMessage('Ping sent! A push notification is queued for your partner.');
      }
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      sendingPing.current = false;
      setBusy(false);
    }
  }, [pair, session]);

  useEffect(() => {
    if (Platform.OS === 'web' || !session || !pair?.partnerId) return;

    let active = true;
    const handleUrl = (url: string) => {
      if (url === 'coupleping://send') void sendPing();
    };
    const subscription = Linking.addEventListener('url', ({ url }) => handleUrl(url));

    if (!initialLinkHandled.current) {
      initialLinkHandled.current = true;
      Linking.getInitialURL()
        .then((url) => {
          if (active && url) handleUrl(url);
        })
        .catch((error: unknown) => showMessage(getErrorMessage(error), true));
    }

    return () => {
      active = false;
      subscription.remove();
    };
  }, [pair, sendPing, session]);

  async function pickAndUploadPhoto() {
    if (!session || !pair?.partnerId) return;

    setPhotoBusy(true);
    showMessage('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: false,
        quality: 0.85,
      });
      if (result.canceled) return;

      const asset = result.assets[0];
      if (!asset) throw new Error('No image was selected.');
      await uploadSharedPhoto(asset, pair.coupleId, session.user.id);
      await loadPhotos();
      showMessage('Photo added to your shared album.');
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function removePhoto(photo: SharedPhoto) {
    if (!session || !pair) return;

    setPhotoBusy(true);
    try {
      await deleteSharedPhoto(photo.path, pair.coupleId, session.user.id);
      await loadPhotos();
      showMessage('Photo removed from your album.');
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      setPhotoBusy(false);
    }
  }

  function confirmRemovePhoto(photo: SharedPhoto) {
    if (Platform.OS === 'web') {
      if (window.confirm('Remove this photo from your shared album?')) {
        void removePhoto(photo);
      }
      return;
    }

    Alert.alert('Remove photo?', 'This removes the photo from your shared album.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          void removePhoto(photo);
        },
      },
    ]);
  }

  async function enableNotifications() {
    if (!supabase || !session) return;
    if (!Device.isDevice) {
      showMessage('Push notifications require a physical device.', true);
      return;
    }

    setBusy(true);
    showMessage('');
    try {
      const permissions = await Notifications.getPermissionsAsync();
      const permission = permissions.granted
        ? permissions
        : await Notifications.requestPermissionsAsync();
      if (!permission.granted) {
        throw new Error('Notification permission was not granted.');
      }

      const projectId =
        Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
      if (!projectId) {
        throw new Error('Configure expo.extra.eas.projectId in app.json before enabling push.');
      }

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('pings', {
          name: 'Pings',
          importance: Notifications.AndroidImportance.HIGH,
          sound: 'default',
        });
      }

      const token = await Notifications.getExpoPushTokenAsync({ projectId });
      const { error } = await supabase.from('push_tokens').upsert(
        {
          user_id: session.user.id,
          expo_push_token: token.data,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );
      if (error) throw error;
      showMessage('Notifications are enabled on this device.');
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      showMessage('');
    } catch (error) {
      showMessage(getErrorMessage(error), true);
    } finally {
      setBusy(false);
    }
  }

  if (!supabase) {
    return (
      <Screen>
        <StatusBar style="dark" />
        <Text style={styles.eyebrow}>COUPLE PING</Text>
        <Text style={styles.title}>A little hello, from anywhere.</Text>
        <Text style={styles.body}>
          Add your Supabase project URL and anon key to .env, then restart Expo.
        </Text>
      </Screen>
    );
  }

  if (!ready) {
    return (
      <Screen>
        <ActivityIndicator color={colors.rose} size="large" />
      </Screen>
    );
  }

  return (
    <Screen>
      <StatusBar style="dark" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.eyebrow}>COUPLE PING</Text>
          <Text style={styles.title}>A little hello, from anywhere.</Text>

          {!session ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                {authMode === 'sign-in' ? 'Welcome back' : 'Create your account'}
              </Text>
              <TextInput
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                onChangeText={setEmail}
                placeholder="Email"
                placeholderTextColor={colors.muted}
                style={styles.input}
                value={email}
              />
              <TextInput
                autoCapitalize="none"
                autoComplete={authMode === 'sign-in' ? 'password' : 'new-password'}
                onChangeText={setPassword}
                onSubmitEditing={submitAuth}
                placeholder="Password"
                placeholderTextColor={colors.muted}
                secureTextEntry
                style={styles.input}
                value={password}
              />
              <PrimaryButton
                disabled={busy}
                label={authMode === 'sign-in' ? 'Sign in' : 'Create account'}
                onPress={submitAuth}
              />
              <Pressable
                disabled={busy}
                onPress={() => {
                  setAuthMode(authMode === 'sign-in' ? 'sign-up' : 'sign-in');
                  showMessage('');
                }}
                style={styles.textButton}
              >
                <Text style={styles.link}>
                  {authMode === 'sign-in' ? 'New here? Create an account' : 'Already registered? Sign in'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              {pair ? (
                <View style={styles.card}>
                  <Text style={styles.sectionTitle}>
                    {pair.partnerId ? 'You’re connected' : 'Your pair is ready'}
                  </Text>
                  <Text style={styles.body}>
                    {pair.partnerId
                      ? 'Send a little reminder that you’re thinking of them.'
                      : 'Share this code with your partner so they can join.'}
                  </Text>
                  <View style={styles.codeBox}>
                    <Text style={styles.code}>{pair.inviteCode}</Text>
                  </View>
                  {pair.partnerId ? (
                    <>
                      <PrimaryButton
                        disabled={busy}
                        label="Send a ping ♥"
                        onPress={sendPing}
                      />
                      {Platform.OS === 'web' ? (
                        <Text style={styles.body}>
                          You can send pings here. Push notifications are enabled from the mobile app.
                        </Text>
                      ) : (
                        <SecondaryButton
                          disabled={busy}
                          label="Enable push notifications"
                          onPress={enableNotifications}
                        />
                      )}
                    </>
                  ) : (
                    <SecondaryButton
                      disabled={busy}
                      label="Refresh pairing status"
                      onPress={() => {
                        loadPair(session.user.id).catch((error: unknown) => {
                          showMessage(getErrorMessage(error), true);
                        });
                      }}
                    />
                  )}
                </View>
              ) : (
                <View style={styles.card}>
                  <Text style={styles.sectionTitle}>Start your little circle</Text>
                  <Text style={styles.body}>
                    Create a pair and share its invite code, or join your partner with their code.
                  </Text>
                  <PrimaryButton
                    disabled={busy}
                    label="Create a pair"
                    onPress={createPair}
                  />
                  <View style={styles.divider} />
                  <TextInput
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={8}
                    onChangeText={setInviteCode}
                    onSubmitEditing={joinPair}
                    placeholder="8-character invite code"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, styles.inviteInput]}
                    value={inviteCode}
                  />
                  <SecondaryButton
                    disabled={busy}
                    label="Join your partner"
                    onPress={joinPair}
                  />
                </View>
              )}
              {pair?.partnerId ? (
                <View style={styles.card}>
                  <Text style={styles.sectionTitle}>Your shared photos</Text>
                  <Text style={styles.body}>
                    Private to the two of you. Photos you add can be seen by your partner.
                  </Text>
                  <PrimaryButton
                    disabled={busy || photoBusy || photosLoading}
                    label="Add a photo"
                    onPress={pickAndUploadPhoto}
                  />
                  <SecondaryButton
                    disabled={busy || photoBusy || photosLoading}
                    label="Refresh album"
                    onPress={() => {
                      loadPhotos().catch((error: unknown) => {
                        showMessage(getErrorMessage(error), true);
                      });
                    }}
                  />
                  {photosLoading ? (
                    <ActivityIndicator color={colors.rose} style={styles.spinner} />
                  ) : photos.length === 0 ? (
                    <Text style={styles.emptyPhotos}>Your album is waiting for its first photo.</Text>
                  ) : (
                    <View style={styles.photoGrid}>
                      {photos.map((photo) => (
                        <View key={photo.path} style={styles.photoTile}>
                          <Image
                            accessibilityLabel="Shared photo"
                            source={{ uri: photo.signedUrl }}
                            style={styles.photoImage}
                          />
                          <View style={styles.photoCaption}>
                            <Text style={styles.photoOwner}>
                              {photo.ownerId === session.user.id ? 'You' : 'Your partner'}
                            </Text>
                            {photo.ownerId === session.user.id ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Remove photo"
                                disabled={photoBusy}
                                onPress={() => confirmRemovePhoto(photo)}
                              >
                                <Text style={styles.photoRemove}>Remove</Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              ) : null}
              <Pressable disabled={busy} onPress={signOut} style={styles.textButton}>
                <Text style={styles.link}>Sign out</Text>
              </Pressable>
            </>
          )}

          {busy ? <ActivityIndicator color={colors.rose} style={styles.spinner} /> : null}
          {message ? (
            <Text style={[styles.message, messageIsError && styles.errorMessage]}>{message}</Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.backgroundGlow} />
      {children}
    </SafeAreaView>
  );
}

function PrimaryButton({
  disabled,
  label,
  onPress,
}: {
  disabled: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryButton,
        pressed && !disabled && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.primaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function SecondaryButton({
  disabled,
  label,
  onPress,
}: {
  disabled: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondaryButton,
        pressed && !disabled && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}

const colors = {
  ink: '#33282B',
  muted: '#8D7F80',
  rose: '#C65D73',
  roseDark: '#A8445A',
  blush: '#F7E6E8',
  paper: '#FFFCFA',
  white: '#FFFFFF',
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.paper },
  backgroundGlow: {
    position: 'absolute',
    top: -150,
    right: -70,
    width: 320,
    height: 320,
    borderRadius: 160,
    backgroundColor: colors.blush,
    opacity: 0.6,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 26,
    paddingVertical: 40,
  },
  eyebrow: {
    color: colors.roseDark,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2.5,
    marginBottom: 12,
  },
  title: {
    color: colors.ink,
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.8,
    lineHeight: 41,
    marginBottom: 30,
    maxWidth: 340,
  },
  card: {
    backgroundColor: colors.white,
    borderColor: '#F2E9E7',
    borderRadius: 24,
    borderWidth: 1,
    padding: 22,
    shadowColor: '#633A43',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.07,
    shadowRadius: 20,
    elevation: 2,
  },
  sectionTitle: {
    color: colors.ink,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
  },
  body: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 18,
  },
  input: {
    backgroundColor: colors.paper,
    borderColor: '#EFE4E2',
    borderRadius: 14,
    borderWidth: 1,
    color: colors.ink,
    fontSize: 16,
    marginBottom: 12,
    minHeight: 52,
    paddingHorizontal: 16,
  },
  inviteInput: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 2,
    textAlign: 'center',
  },
  primaryButton: {
    alignItems: 'center',
    backgroundColor: colors.rose,
    borderRadius: 16,
    justifyContent: 'center',
    minHeight: 56,
    paddingHorizontal: 18,
    marginTop: 4,
  },
  primaryButtonText: {
    color: colors.white,
    fontSize: 17,
    fontWeight: '700',
  },
  secondaryButton: {
    alignItems: 'center',
    backgroundColor: colors.blush,
    borderRadius: 16,
    justifyContent: 'center',
    minHeight: 52,
    paddingHorizontal: 16,
    marginTop: 12,
  },
  secondaryButtonText: {
    color: colors.roseDark,
    fontSize: 15,
    fontWeight: '700',
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.55 },
  textButton: { alignSelf: 'center', padding: 14 },
  link: { color: colors.roseDark, fontSize: 14, fontWeight: '600' },
  codeBox: {
    alignItems: 'center',
    backgroundColor: colors.blush,
    borderRadius: 16,
    justifyContent: 'center',
    marginBottom: 18,
    minHeight: 70,
  },
  code: {
    color: colors.roseDark,
    fontSize: 27,
    fontWeight: '800',
    letterSpacing: 5,
  },
  photoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 18,
  },
  photoTile: {
    backgroundColor: colors.paper,
    borderRadius: 14,
    overflow: 'hidden',
    width: '47%',
  },
  photoImage: {
    aspectRatio: 1,
    backgroundColor: colors.blush,
    width: '100%',
  },
  photoCaption: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 36,
    paddingHorizontal: 8,
  },
  photoOwner: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  photoRemove: { color: colors.roseDark, fontSize: 12, fontWeight: '700' },
  emptyPhotos: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 18,
    textAlign: 'center',
  },
  divider: { borderTopColor: '#F2E9E7', borderTopWidth: 1, marginVertical: 18 },
  spinner: { marginTop: 18 },
  message: {
    color: colors.roseDark,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 18,
    textAlign: 'center',
  },
  errorMessage: { color: '#A23939' },
});
