/**
 * Example logger & request timer middleware for monitoring database setup or IoT tasks.
 */
function exampleHandler(req, res, next) {
  const start = Date.now();
  
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.info(`[API LOG] ${req.method} ${req.originalUrl} | Status: ${res.statusCode} | Duration: ${duration}ms`);
  });

  next();
}

module.exports = exampleHandler;
