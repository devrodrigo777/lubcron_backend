const { execSync } = require('child_process');
require('dotenv').config();

const dbConfig = {
  user: process.env.DB_USER,
  host: process.env.DB_HOST || '127.0.0.200',
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: parseInt(process.env.DB_PORT || '5432', 10),
};

const connectionString = process.env.DATABASE_URL || 
  `postgresql://${dbConfig.user}:${encodeURIComponent(dbConfig.password)}@${dbConfig.host}:${dbConfig.port}/${dbConfig.database}?schema=public`;

console.log('[Schema Push] Construindo string de conexão dinâmica...');
try {
  execSync('npx prisma db push --schema=backend/prisma/schema.prisma', {
    env: {
      ...process.env,
      DATABASE_URL: connectionString
    },
    stdio: 'inherit'
  });
  console.log('[Schema Push] Banco de dados atualizado com sucesso!');
} catch (e) {
  console.error('[Schema Push] Erro ao sincronizar esquema:', e.message);
  process.exit(1);
}
