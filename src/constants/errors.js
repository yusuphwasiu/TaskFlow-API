export const ERROR_CODES = {
  BAD_REQUEST: {
    statusCode: 400,
    message: 'Bad Request',
  },
  UNAUTHORIZED: {
    statusCode: 401,
    message: 'Authentication required',
  },
  FORBIDDEN: {
    statusCode: 403,
    message: 'Forbidden',
  },
  NOT_FOUND: {
    statusCode: 404,
    message: 'Not Found',
  },
  CONFLICT: {
    statusCode: 409,
    message: 'Conflict',
  },
  RATE_LIMIT_EXCEEDED: {
    statusCode: 429,
    message: 'Rate limit exceeded',
  },
  MISSING_PARAMETER: {
    statusCode: 422,
    message: 'Missing required parameter',
  },
  INTERNAL_SERVER_ERROR: {
    statusCode: 500,
    message: 'Internal server error',
  },
  SERVICE_UNAVAILABLE: {
    statusCode: 503,
    message: 'Service unavailable',
  },
  METHOD_NOT_ALLOWED: {
    statusCode: 405,
    message: 'Method Not Allowed',
  },
  REQUEST_TIMEOUT: {
    statusCode: 408,
    message: 'Request Timeout',
  },
  UNSUPPORTED_MEDIA_TYPE: {
    statusCode: 415,
    message: 'Unsupported Media Type',
  },
};
