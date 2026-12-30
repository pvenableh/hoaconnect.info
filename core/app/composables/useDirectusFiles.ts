/**
 * useDirectusFiles - File operations composable
 * 
 * Handles file uploads, downloads, updates, and deletions
 * using native Directus SDK methods
 * 
 * Usage:
 * const { list, get, upload, update, remove, getUrl } = useDirectusFiles()
 */

import { failureReason } from "#core/shared/failure-reason"
import { fitForUpload } from '#core/app/utils/photo-upload'

export const useDirectusFiles = () => {
  const config = useRuntimeConfig()
  const { loggedIn } = useUserSession()
  
  /**
   * Get file URL with optional transformations
   */
  const getUrl = (fileId: string, options?: {
    width?: number
    height?: number
    fit?: 'cover' | 'contain' | 'inside' | 'outside'
    quality?: number
    format?: 'jpg' | 'png' | 'webp' | 'tiff' | 'avif'
  }) => {
    if (!fileId) return null

    const baseUrl = `${config.public.directus.url}/assets/${fileId}`

    if (!options) return baseUrl

    const params = new URLSearchParams()

    if (options.width) params.append('width', options.width.toString())
    if (options.height) params.append('height', options.height.toString())
    if (options.fit) params.append('fit', options.fit)
    if (options.quality) params.append('quality', options.quality.toString())
    if (options.format) params.append('format', options.format)

    return `${baseUrl}?${params.toString()}`
  }

  /**
   * Get a URL that carries the caller's session — for files the public policy
   * does NOT serve.
   *
   * `getUrl()` above builds a bare `admin.hoaconnect.info/assets/<id>`, which
   * only resolves for files the Directus public policy grants. That grant is now
   * filtered to images, so a document, recording or archive fetched that way
   * comes back 403. Those go through the app instead, which checks the session
   * and the file's owning organization before streaming a byte.
   *
   * Use this for anything a member downloads. Do NOT use it for an image that
   * ends up inside an email or on an anonymous landing page: a mail client
   * opening an inbox has no session, so such an image must keep the direct
   * `getUrl()` form and stay publicly readable.
   */
  const getAuthUrl = (fileId: string, options?: { download?: boolean }) => {
    if (!fileId) return null
    return `/api/directus/assets/${fileId}${options?.download ? '?download' : ''}`
  }

  /**
   * Get optimized image URL that preserves transparency
   * Uses webp format with 'inside' fit to avoid black backgrounds
   *
   * @param fileId - The Directus file ID
   * @param size - Target size (width). Common sizes: 'xs'=32, 'sm'=64, 'md'=128, 'lg'=256, 'xl'=512
   * @param options - Additional options to override defaults
   */
  const getOptimizedUrl = (
    fileId: string,
    size: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number = 'md',
    options?: {
      format?: 'webp' | 'png' | 'avif'
      quality?: number
      fit?: 'inside' | 'cover'
    }
  ) => {
    if (!fileId) return null

    const sizeMap = { xs: 32, sm: 64, md: 128, lg: 256, xl: 512 }
    const width = typeof size === 'number' ? size : sizeMap[size]

    return getUrl(fileId, {
      width,
      fit: options?.fit ?? 'inside',
      format: options?.format ?? 'webp',
      quality: options?.quality ?? 80
    })
  }
  
  /**
   * List files with optional filtering
   */
  const list = async (query?: {
    filter?: Record<string, any>
    fields?: string[]
    sort?: string[]
    limit?: number
    search?: string
  }) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch('/api/directus/files', {
      method: 'POST',
      body: {
        operation: 'list',
        query
      }
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to fetch files'))
    }
    
    return data.value
  }
  
  /**
   * Get single file metadata
   */
  const get = async (fileId: string, fields?: string[]) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch('/api/directus/files', {
      method: 'POST',
      body: {
        operation: 'get',
        id: fileId,
        query: { fields }
      }
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to fetch file'))
    }
    
    return data.value
  }
  
  /**
   * Upload a file. A photo over 4 MB is redrawn smaller first
   * (fitForUpload); anything still over the host's body limit is refused
   * here, since the request would fail with no reason given.
   */
  const upload = async (file: File, metadata?: {
    title?: string
    description?: string
    folder?: string | { id: string }
    tags?: string[]
  }) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    const ready = await fitForUpload(file)
    if (ready.error !== undefined) throw new Error(ready.error)

    const formData = new FormData()
    formData.append('file', ready.file)

    if (metadata) {
      Object.entries(metadata).forEach(([key, value]) => {
        // Skip undefined and null values
        if (value === undefined || value === null) {
          return
        }
        // Handle folder as either string ID or object with id property
        if (key === 'folder' && typeof value === 'object' && 'id' in value) {
          formData.append(key, (value as { id: string }).id)
        } else if (Array.isArray(value)) {
          formData.append(key, JSON.stringify(value))
        } else {
          formData.append(key, String(value))
        }
      })
    }
    
    const { data, error } = await useFetch('/api/directus/files/upload', {
      method: 'POST',
      body: formData
    })
    
    if (error.value) {
      // The route's reason is in the body; error.value.message is ofetch's
      // `[POST] "…": 500` line.
      throw new Error(failureReason(error.value, 'Failed to upload file'))
    }
    
    return data.value
  }
  
  /**
   * Update file metadata
   */
  const update = async (fileId: string, updates: {
    title?: string
    description?: string
    folder?: string
    tags?: string[]
  }) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch('/api/directus/files', {
      method: 'POST',
      body: {
        operation: 'update',
        id: fileId,
        data: updates
      }
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to update file'))
    }
    
    return data.value
  }
  
  /**
   * Delete file
   */
  const remove = async (fileId: string | string[]) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { error } = await useFetch('/api/directus/files', {
      method: 'POST',
      body: {
        operation: 'delete',
        id: fileId
      }
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to delete file'))
    }
    
    return true
  }
  
  /**
   * Import file from URL
   */
  const importFromUrl = async (url: string, metadata?: {
    title?: string
    description?: string
    folder?: string
  }) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }

    const { data, error } = await useFetch('/api/directus/files/import', {
      method: 'POST',
      body: {
        url,
        ...metadata
      }
    })

    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to import file'))
    }

    return data.value
  }

  /**
   * List files by folder
   */
  const listByFolder = async (folderId: string | null, query?: {
    fields?: string[]
    sort?: string[]
    limit?: number
    search?: string
  }) => {
    const filter = folderId
      ? { folder: { _eq: folderId } }
      : { folder: { _null: true } }

    return await list({
      filter,
      ...query
    })
  }

  /**
   * Get files in root folder (no folder assigned)
   */
  const listRootFiles = async (query?: {
    fields?: string[]
    sort?: string[]
    limit?: number
    search?: string
  }) => {
    return await listByFolder(null, query)
  }

  /**
   * Move file(s) to a folder
   */
  const moveToFolder = async (fileId: string | string[], folderId: string | null) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }

    const fileIds = Array.isArray(fileId) ? fileId : [fileId]

    // Update each file's folder
    const promises = fileIds.map(id => update(id, { folder: folderId }))

    const results = await Promise.all(promises)

    return Array.isArray(fileId) ? results : results[0]
  }

  /**
   * Count files in a folder
   */
  const countInFolder = async (folderId: string | null) => {
    const filter = folderId
      ? { folder: { _eq: folderId } }
      : { folder: { _null: true } }

    const result = await list({
      filter,
      fields: ['id'],
      limit: -1
    })

    return Array.isArray(result) ? result.length : 0
  }

  return {
    // Basic operations
    list,
    get,
    upload,
    update,
    remove,
    delete: remove, // Alias
    importFromUrl,
    getUrl,
    getAuthUrl,
    getOptimizedUrl,

    // Folder operations
    listByFolder,
    listRootFiles,
    moveToFolder,
    countInFolder
  }
}
