import { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import dotenv from 'dotenv';
dotenv.config();

const s3Client = new S3Client({
  region: process.env.S3_REGION || "auto",
  endpoint: process.env.S3_ENDPOINT,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  }
});

export const uploadAsset = async (fileBuffer: Buffer, fileName: string, mimeType: string): Promise<string> => {
  const bucketName = process.env.S3_BUCKET_NAME;
  if (!bucketName) throw new Error("S3_BUCKET_NAME is not set");

  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: fileName,
    Body: fileBuffer,
    ContentType: mimeType,
    ACL: "public-read"
  });

  await s3Client.send(command);

  const publicUrl = process.env.S3_PUBLIC_URL;
  if (!publicUrl) throw new Error("S3_PUBLIC_URL is not set");

  // Ensure no hardcoded .r2.dev domains! Prefix with our custom domain.
  return `${publicUrl.replace(/\/$/, '')}/${fileName}`;
};

// ---------------------------------------------------------------------------
// POS till backups (private objects — never public-read)
// ---------------------------------------------------------------------------
function requireBucket(): string {
  const bucketName = process.env.S3_BUCKET_NAME;
  if (!bucketName) throw new Error("S3_BUCKET_NAME is not set");
  return bucketName;
}

export const putBackupObject = async (key: string, body: Buffer): Promise<void> => {
  await s3Client.send(
    new PutObjectCommand({
      Bucket: requireBucket(),
      Key: key,
      Body: body,
      ContentType: "application/zip",
    })
  );
};

export const listBackupObjects = async (
  prefix: string
): Promise<Array<{ key: string; size: number; lastModified: string }>> => {
  const out: Array<{ key: string; size: number; lastModified: string }> = [];
  let token: string | undefined;
  do {
    const resp = await s3Client.send(
      new ListObjectsV2Command({ Bucket: requireBucket(), Prefix: prefix, ContinuationToken: token })
    );
    for (const obj of resp.Contents || []) {
      if (obj.Key) {
        out.push({
          key: obj.Key,
          size: Number(obj.Size || 0),
          lastModified: obj.LastModified ? obj.LastModified.toISOString() : "",
        });
      }
    }
    token = resp.IsTruncated ? resp.NextContinuationToken : undefined;
  } while (token);
  return out.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
};

export const deleteBackupObject = async (key: string): Promise<void> => {
  await s3Client.send(new DeleteObjectCommand({ Bucket: requireBucket(), Key: key }));
};

export const getBackupObject = async (key: string): Promise<Buffer> => {
  const resp = await s3Client.send(new GetObjectCommand({ Bucket: requireBucket(), Key: key }));
  const bytes = await resp.Body?.transformToByteArray();
  return Buffer.from(bytes || []);
};
