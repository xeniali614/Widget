import * as Crypto from 'expo-crypto';
import type { ImagePickerAsset } from 'expo-image-picker';
import { supabase } from './supabase';

const BUCKET_NAME = 'couple-photos';
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

export type SharedPhoto = {
  path: string;
  signedUrl: string;
  ownerId: string;
  createdAt: string;
};

export async function listSharedPhotos(
  coupleId: string,
  memberIds: string[],
): Promise<SharedPhoto[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const client = supabase;

  const filesByMember = await Promise.all(
    memberIds.map(async (memberId) => {
      const { data, error } = await client.storage
        .from(BUCKET_NAME)
        .list(`${coupleId}/${memberId}`, {
          limit: 100,
          sortBy: { column: 'created_at', order: 'desc' },
        });
      if (error) throw error;

      return data
        .filter((file) => file.id !== null)
        .map((file) => ({
          path: `${coupleId}/${memberId}/${file.name}`,
          ownerId: memberId,
          createdAt: file.created_at ?? '',
        }));
    }),
  );

  const files = filesByMember.flat();
  if (files.length === 0) return [];

  const { data, error } = await client.storage
    .from(BUCKET_NAME)
    .createSignedUrls(files.map((file) => file.path), 60 * 60);
  if (error) throw error;

  return data.flatMap((item, index) => {
    if (item.error) throw new Error(item.error);
    if (!item.path || !item.signedUrl) return [];

    return [{
      path: item.path,
      signedUrl: item.signedUrl,
      ownerId: files[index].ownerId,
      createdAt: files[index].createdAt,
    }];
  });
}

export async function uploadSharedPhoto(
  asset: ImagePickerAsset,
  coupleId: string,
  userId: string,
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const client = supabase;

  const fileExtension = asset.fileName?.split('.').pop()?.toLowerCase();
  const inferredMimeType =
    fileExtension === 'png'
      ? 'image/png'
      : fileExtension === 'webp'
        ? 'image/webp'
        : fileExtension === 'heic'
          ? 'image/heic'
          : 'image/jpeg';
  const mimeType = (asset.mimeType ?? inferredMimeType).toLowerCase();
  const extension = MIME_EXTENSIONS[mimeType];
  if (!extension) {
    throw new Error('Choose a JPEG, PNG, WebP, or HEIC image.');
  }
  if (asset.fileSize !== undefined && asset.fileSize > MAX_FILE_SIZE) {
    throw new Error('Choose an image no larger than 10 MiB.');
  }

  const response = await fetch(asset.uri);
  if (!response.ok) throw new Error('Could not read the selected image.');
  const fileData = await response.arrayBuffer();
  if (fileData.byteLength > MAX_FILE_SIZE) {
    throw new Error('Choose an image no larger than 10 MiB.');
  }

  const path = `${coupleId}/${userId}/${Crypto.randomUUID()}.${extension}`;
  const { error } = await client.storage.from(BUCKET_NAME).upload(path, fileData, {
    contentType: mimeType,
    upsert: false,
  });
  if (error) throw error;
}

export async function deleteSharedPhoto(
  path: string,
  coupleId: string,
  userId: string,
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const client = supabase;
  if (!path.startsWith(`${coupleId}/${userId}/`)) {
    throw new Error('You can only delete photos you uploaded.');
  }

  const { error } = await client.storage.from(BUCKET_NAME).remove([path]);
  if (error) throw error;
}
