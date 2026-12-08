export const failure = (status, message) => Object.assign(new Error(message), { status })
export const value = (input, max) => typeof input === 'string' ? input.trim().slice(0, max) : ''
