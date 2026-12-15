import { failureReason } from "#core/shared/failure-reason";

/**
 * useDirectusUser - User-specific operations composable
 * 
 * Handles current user operations, profile updates, user management,
 * invitations, and password resets using native Directus SDK methods
 * 
 * Usage:
 * const { me, updateProfile, resetPassword } = useDirectusUser()
 */

export const useDirectusUser = () => {
  const { loggedIn } = useUserSession()
  
  /**
   * Get current user data
   */
  const me = async (fields: string[] = ['*', 'role.*']) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch('/api/directus/users/me', {
      method: 'GET',
      query: { fields: fields.join(',') }
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to fetch user data'))
    }
    
    return data.value
  }
  
  /**
   * Update current user's profile
   */
  const updateProfile = async (updates: Record<string, any>) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch('/api/directus/users/me', {
      method: 'PATCH',
      body: updates
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to update profile'))
    }
    
    return data.value
  }
  
  /**
   * Request password reset
   *
   * `$fetch`, not `useFetch`: these run from click handlers, where useFetch
   * can answer a repeat call from its cache without reaching the server.
   */
  const requestPasswordReset = async (email: string) => {
    try {
      return await $fetch('/api/directus/users/password-reset-request', {
        method: 'POST',
        body: { email }
      })
    } catch (error: any) {
      throw new Error(failureReason(error, 'Failed to request password reset'), { cause: error })
    }
  }
  
  /**
   * Reset password with token
   */
  const resetPassword = async (token: string, password: string) => {
    try {
      return await $fetch('/api/directus/users/password-reset', {
        method: 'POST',
        body: { token, password }
      })
    } catch (error: any) {
      throw new Error(failureReason(error, 'Failed to reset password'), { cause: error })
    }
  }
  
  /**
   * Get user by ID (admin only)
   */
  const getUser = async (userId: string, fields: string[] = ['*', 'role.*']) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch(`/api/directus/users/${userId}`, {
      method: 'GET',
      query: { fields: fields.join(',') }
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to fetch user'))
    }
    
    return data.value
  }
  
  /**
   * Update user by ID (admin only)
   */
  const updateUser = async (userId: string, updates: Record<string, any>) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch(`/api/directus/users/${userId}`, {
      method: 'PATCH',
      body: updates
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to update user'))
    }
    
    return data.value
  }
  
  /**
   * Delete user by ID (admin only)
   */
  const deleteUser = async (userId: string) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { error } = await useFetch(`/api/directus/users/${userId}`, {
      method: 'DELETE'
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to delete user'))
    }
    
    return true
  }
  
  /**
   * List users (admin only)
   */
  const listUsers = async (query?: {
    filter?: Record<string, any>
    fields?: string[]
    sort?: string[]
    limit?: number
  }) => {
    if (!loggedIn.value) {
      throw new Error('Authentication required')
    }
    
    const { data, error } = await useFetch('/api/directus/users', {
      method: 'POST',
      body: { query }
    })
    
    if (error.value) {
      throw new Error(failureReason(error.value, 'Failed to fetch users'))
    }
    
    return data.value
  }
  
  return {
    // Current user
    me,
    updateProfile,
    
    // Invitations
    
    // Password management
    requestPasswordReset,
    resetPassword,
    
    // User management (admin)
    getUser,
    updateUser,
    deleteUser,
    listUsers
  }
}
