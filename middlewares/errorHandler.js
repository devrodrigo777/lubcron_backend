/**
 * Centralized error handling middleware following clean architecture principles.
 */
function errorHandler(err, req, res, next) {
  console.error('[Error Handler] Caught exception:', err);

  const statusCode = err.statusCode || 500;
  const message = err.message || 'Ocorreu um erro interno de servidor.';

  // Handling Prisma specific Errors
  if (err.code && err.code.startsWith('P')) {
    return res.status(400).json({
      success: false,
      error: 'QueryError',
      message: 'Falha na validação dos dados de banco.',
      details: err.meta || null,
      code: err.code
    });
  }

  // Generic formatting
  res.status(statusCode).json({
    success: false,
    error: err.name || 'InternalServerError',
    message: message
  });
}

module.exports = errorHandler;
