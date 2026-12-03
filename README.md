# Lubcron API

Backend API for the Lubcron industrial lubrication management system.

## Technologies

- Node.js
- Express
- Prisma ORM
- PostgreSQL
- JSON Web Tokens
- Web Push

## Features

- User authentication
- Company and tenant management
- Asset and equipment management
- Lubricant management
- Lubrication points
- Service executions
- Scheduled tasks and calendars
- Support tickets
- Document repository
- Alerts and push notifications
- Real-time communication
- Role and permission control
- Protected file uploads

## Requirements

- Node.js
- PostgreSQL
- npm

## Installation

```bash
npm install
npx prisma generate
npx prisma migrate dev
```

## Environment Variables

Create a `.env` file in the project root:

```env
DATABASE_URL=postgresql://user:password@localhost:5432/lubcron
JWT_SECRET=your_jwt_secret
BACKEND_PORT=3001
NODE_ENV=development
ALLOWED_ORIGINS=http://localhost:3000
PG_SSL=false
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
```

You can also configure the database connection separately:

```env
DB_HOST=localhost
DB_PORT=5432
DB_NAME=lubcron
DB_USER=postgres
DB_PASSWORD=password
```

## Running the Project

Development mode:

```bash
npm run dev
```

Production mode:

```bash
npm start
```

The API will be available at:

```text
http://localhost:3001
```

## Prisma Commands

Generate the Prisma client:

```bash
npm run prisma:generate
```

Run migrations:

```bash
npm run prisma:migrate
```

## Main Routes

- `/auth` - Authentication
- `/setup` - Initial setup
- `/assets` - Assets and equipment
- `/executions` - Executions and work orders
- `/support` - Support tickets
- `/companies` - Companies and settings
- `/realtime` - Real-time communication
- `/repository` - Documents
- `/roles` - Roles and permissions
- `/time` - Server time
- `/uploads` - Uploaded files

## Project Structure

```text
controllers/   Route controllers
services/      Business logic
routes/        Route definitions
middlewares/   Authentication and error handling
config/        Database configuration
prisma/        Prisma schema and migrations
scripts/       Utility scripts
uploads/       Uploaded files
```
