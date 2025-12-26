import { S3Client, PutObjectCommand, DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { logger } from './logger';

/**
 * Object Storage Service for Cloudflare R2
 * Compatible with AWS S3 API
 */

// Initialize S3 client for R2 (S3-compatible)
const s3Client = new S3Client({
  region: process.env.AWS_REGION || 'auto',
  endpoint: process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || '',
  },
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME || process.env.S3_BUCKET_NAME || 'ugli-images';
const PUBLIC_URL = process.env.R2_PUBLIC_URL || process.env.S3_PUBLIC_URL || `https://images.ugli.design`;

/**
 * Check if R2 object storage is properly configured
 */
export function isR2Configured(): boolean {
  return !!(process.env.R2_ACCOUNT_ID && 
            process.env.R2_ACCESS_KEY_ID && 
            process.env.R2_SECRET_ACCESS_KEY && 
            process.env.R2_BUCKET_NAME);
}

/**
 * Upload an image to R2 object storage
 * @param imageId - Unique identifier for the image (UUID string)
 * @param buffer - Image data as Buffer
 * @param mimeType - MIME type of the image (e.g., 'image/png')
 * @param isPublic - Whether the image should be publicly accessible
 * @returns Public URL of the uploaded image
 */
export async function uploadImage(
  imageId: string,
  buffer: Buffer,
  mimeType: string,
  isPublic: boolean = false
): Promise<string> {
  const extension = getExtension(mimeType);
  const key = isPublic 
    ? `public/${imageId}.${extension}`
    : `private/${imageId}.${extension}`;

  try {
    const upload = new Upload({
      client: s3Client,
      params: {
        Bucket: BUCKET_NAME,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        CacheControl: 'public, max-age=31536000, immutable',
      },
    });

    await upload.done();
    
    const url = `${PUBLIC_URL}/${key}`;
    
    logger.info('Image uploaded to object storage', {
      source: 'storage',
      imageId,
      key,
      size: buffer.length,
      isPublic,
    });
    
    return url;
  } catch (error) {
    logger.error('Failed to upload image to object storage', error as Error, {
      source: 'storage',
      imageId,
      key,
    });
    throw error;
  }
}

/**
 * Upload image to R2 with fallback to base64.
 * Returns storage info for database storage.
 * @param imageId - Unique identifier for the image (UUID string)
 * @param base64Data - Base64-encoded image data
 * @param mimeType - MIME type of the image
 * @param isPublic - Whether the image is public
 * @returns Object with imageUrl, storageType, and storageUrl
 */
export async function uploadImageWithFallback(
  imageId: string,
  base64Data: string,
  mimeType: string,
  isPublic: boolean = false
): Promise<{ imageUrl: string; storageType: string; storageUrl: string | null }> {
  if (!isR2Configured()) {
    logger.warn('R2 not configured, using base64 storage', { source: 'storage' });
    return {
      imageUrl: `data:${mimeType};base64,${base64Data}`,
      storageType: 'database',
      storageUrl: null,
    };
  }

  try {
    const buffer = Buffer.from(base64Data, 'base64');
    const r2Url = await uploadImage(imageId, buffer, mimeType, isPublic);
    
    return {
      imageUrl: r2Url,
      storageType: 'object',
      storageUrl: r2Url,
    };
  } catch (error) {
    logger.warn('R2 upload failed, falling back to base64 storage', { 
      source: 'storage',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
    return {
      imageUrl: `data:${mimeType};base64,${base64Data}`,
      storageType: 'database',
      storageUrl: null,
    };
  }
}

/**
 * Delete an image from R2 object storage
 * @param imageId - Unique identifier for the image (UUID string)
 * @param isPublic - Whether the image is in the public or private folder
 */
export async function deleteImage(imageId: string, isPublic: boolean = false): Promise<void> {
  // Try all common extensions since we don't know which one was used
  const extensions = ['png', 'jpg', 'jpeg', 'webp'];
  
  for (const ext of extensions) {
    const key = isPublic ? `public/${imageId}.${ext}` : `private/${imageId}.${ext}`;
    
    try {
      await s3Client.send(new DeleteObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      }));
      
      logger.info('Image deleted from object storage', {
        source: 'storage',
        imageId,
        key,
      });
      
      // If successful, no need to try other extensions
      break;
    } catch (error: any) {
      // Ignore 404 errors (file doesn't exist)
      if (error.name !== 'NoSuchKey' && error.$metadata?.httpStatusCode !== 404) {
        logger.error('Failed to delete image from object storage', error as Error, {
          source: 'storage',
          imageId,
          key,
        });
      }
    }
  }
}

/**
 * Check if an image exists in R2 object storage
 * @param imageId - Unique identifier for the image (UUID string)
 * @param isPublic - Whether the image is in the public or private folder
 * @returns True if the image exists, false otherwise
 */
export async function imageExists(imageId: string, isPublic: boolean = false): Promise<boolean> {
  const extensions = ['png', 'jpg', 'jpeg', 'webp'];
  
  for (const ext of extensions) {
    const key = isPublic ? `public/${imageId}.${ext}` : `private/${imageId}.${ext}`;
    
    try {
      await s3Client.send(new HeadObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      }));
      
      return true;
    } catch (error: any) {
      // Continue checking other extensions
      continue;
    }
  }
  
  return false;
}

/**
 * Get the file extension for a given MIME type
 * @param mimeType - MIME type of the image
 * @returns File extension (without the dot)
 */
function getExtension(mimeType: string): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  return map[mimeType] || 'png';
}

/**
 * Get object storage statistics
 * @returns Statistics about the object storage service
 */
export function getStorageStats() {
  return {
    provider: process.env.R2_BUCKET_NAME ? 'Cloudflare R2' : 'AWS S3',
    bucket: BUCKET_NAME,
    publicUrl: PUBLIC_URL,
    configured: !!(process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID),
  };
}
