import { randomUUID } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { v2 as cloudinary } from 'cloudinary'
import multer from 'multer'

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 2 } }).single('file')

const signatures = [
  ['image/png', b => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ['image/jpeg', b => b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
  ['image/gif', b => /^GIF8[79]a/.test(b.toString('ascii', 0, 6))],
  ['image/webp', b => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
  ['application/pdf', b => b.toString('ascii', 0, 5) === '%PDF-'],
  ['audio/ogg', b => b.toString('ascii', 0, 4) === 'OggS'],
  ['audio/webm', b => b.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'))],
  ['audio/wav', b => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'],
  ['audio/mpeg', b => b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 224) === 224)],
  ['audio/mp4', b => b.toString('ascii', 4, 8) === 'ftyp' && (b.toString('ascii', 8, 12) === 'M4A ' || b.includes(Buffer.from('soun')))],
]
const extensions = {
  'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/gif': ['.gif'], 'image/webp': ['.webp'],
  'application/pdf': ['.pdf'], 'text/plain': ['.txt', '.csv', '.md'],
  'audio/ogg': ['.ogg', '.oga'], 'audio/webm': ['.webm'], 'audio/wav': ['.wav'],
  'audio/mpeg': ['.mp3'], 'audio/mp4': ['.m4a', '.mp4'],
}

function identify(file) {
  const matched = signatures.find(([, matches]) => matches(file.buffer))
  if (matched) return matched[0]
  if (['.txt', '.csv', '.md'].includes(extname(file.originalname).toLowerCase())) {
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer)
      if (!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(decoded)) return 'text/plain'
    } catch { return null }
  }
  return null
}

export function createMediaService(db, directory, cloudUrl) {
  if (cloudUrl) {
    const credentials = new URL(cloudUrl)
    cloudinary.config({ cloud_name: credentials.hostname, api_key: decodeURIComponent(credentials.username), api_secret: decodeURIComponent(credentials.password), secure: true })
  }
  return {
    async store(ownerId, file, purpose = 'attachment') {
      const mime = file?.buffer.length && identify(file)
      if (!mime || (purpose === 'avatar' && !mime.startsWith('image/'))) {
        throw Object.assign(new Error('Choose a supported image, PDF, text document or audio file.'), { status: 415 })
      }
      const _id = randomUUID()
      const original = basename(file.originalname.replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f]/g, '')
      const extension = extname(original).toLowerCase()
      const suffix = extensions[mime].includes(extension) ? extension : extensions[mime][0]
      const stem = basename(original, extname(original)).trim().slice(0, 110) || 'Attachment'
      const name = stem + suffix
      const asset = { _id, ownerId, name, mime, bytes: file.size, purpose }
      if (cloudUrl) {
        const result = await new Promise((resolve, reject) => {
          cloudinary.uploader.upload_stream({ public_id: 'connectai/' + _id + suffix, resource_type: 'raw', type: 'authenticated', overwrite: false, timeout: 20_000 }, (error, result) => {
            if (error) reject(Object.assign(new Error('The file could not be stored. Please try again.'), { status: 502 }))
            else resolve(result)
          }).end(file.buffer)
        })
        asset.publicId = result.public_id
      } else {
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, _id), file.buffer, { flag: 'wx' })
      }
      try { await db.media.insertOne(asset) } catch (error) {
        const remove = asset.publicId
          ? cloudinary.uploader.destroy(asset.publicId, { resource_type: 'raw', type: 'authenticated' })
          : unlink(join(directory, _id))
        await remove.catch(() => {})
        throw error
      }
      return asset
    },
    async bytes(asset) {
      if (asset.fixture) return Buffer.from(asset.fixture, 'base64')
      if (!asset.publicId) return readFile(join(directory, asset._id))
      const url = cloudinary.url(asset.publicId, { type: 'authenticated', resource_type: 'raw', sign_url: true, secure: true })
      const result = await fetch(url, { signal: AbortSignal.timeout(15000) })
      if (!result.ok) throw Object.assign(new Error('The file could not be loaded.'), { status: 502 })
      return Buffer.from(await result.arrayBuffer())
    },
  }
}

export const mediaView = ({ _id, name, mime, bytes }) => ({ id: _id, name, mime, bytes })
