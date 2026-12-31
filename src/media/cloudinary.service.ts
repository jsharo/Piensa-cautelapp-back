import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  async storeImage(dataUrlOrUrl: string, folder: string): Promise<string> {
    const value = dataUrlOrUrl.trim();
    if (!value) {
      throw new ServiceUnavailableException('La imagen está vacía');
    }
    if (/^https?:\/\//i.test(value)) {
      return value;
    }

    try {
      return await this.uploadToCloudinary(value, folder);
    } catch (error) {
      this.logger.warn(`Cloudinary no disponible, se guarda en disco: ${error instanceof Error ? error.message : error}`);
      return this.saveToDisk(value, folder);
    }
  }

  private async uploadToCloudinary(file: string, folder: string): Promise<string> {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret) {
      throw new Error('Faltan credenciales de Cloudinary');
    }

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = createHash('sha1')
      .update(`folder=${folder}&timestamp=${timestamp}${apiSecret}`)
      .digest('hex');

    const body = new FormData();
    body.append('file', file.startsWith('data:') ? file : `data:image/jpeg;base64,${file}`);
    body.append('api_key', apiKey);
    body.append('timestamp', timestamp);
    body.append('folder', folder);
    body.append('signature', signature);

    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body,
    });
    const payload = (await response.json()) as { secure_url?: string; error?: { message?: string } };
    if (!response.ok || !payload.secure_url) {
      throw new Error(payload.error?.message || `Cloudinary respondió ${response.status}`);
    }
    return payload.secure_url;
  }

  private async saveToDisk(file: string, folder: string): Promise<string> {
    const match = file.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    const mime = match?.[1] || 'image/jpeg';
    const base64 = match?.[2] || file;
    const extension = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    const uploadsDir = join(process.cwd(), 'uploads', folder);
    await mkdir(uploadsDir, { recursive: true });
    const filename = `${randomUUID()}.${extension}`;
    await writeFile(join(uploadsDir, filename), Buffer.from(base64, 'base64'));
    const publicBase =
      process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT ?? 3000}`;
    return `${publicBase.replace(/\/$/, '')}/uploads/${folder}/${filename}`;
  }
}
