const { prisma } = require('../config/db');
const { execSync } = require('child_process');
const path = require('path');
const bcrypt = require('bcryptjs');

class DatabaseSetupService {
  /**
   * Safe execution of schema migration and seed.
   */
  async seedInitialTenantAndAssetTree() {
    console.log('[Setup Service] Iniciando sincronização e semeadura de dados...');

    // 1. Synchronize PostgreSQL database tables if they do not exist
    try {
      console.log('[Setup Service] Sincronizando tabelas com o PostgreSQL usando Prisma push...');
      const backendRoot = path.resolve(__dirname, '..');
      
      // Execute prisma db push to ensure schema is fully updated & tables created in target db
      execSync('npx prisma db push --skip-generate', {
        cwd: backendRoot,
        env: { ...process.env, DEBUG: 'prisma*' },
        stdio: 'inherit'
      });
      console.log('[Setup Service] Tabelas sincronizadas de forma bem-sucedida!');
    } catch (err) {
      console.error('[Setup Service] Alerta/Erro na sincronização automática das tabelas:', err.message);
    }

    // Hash the secure credentials
    const supervisorHash = await bcrypt.hash('supervisor', 10);
    const demoUserHash = await bcrypt.hash('123456', 10);

    // 2. Create Global Supervisor Tenant
    console.log('[Setup Service] Semeando Tenant Global Admin...');
    const globalTenant = await prisma.tenant.upsert({
      where: { id: 'admin' },
      update: { name: 'Sistema Admin' },
      create: {
        id: 'admin',
        name: 'Sistema Admin',
        companyId: 'admin'
      }
    });

    // 3. Create Global Admin User
    console.log('[Setup Service] Semeando Usuário Global Admin...');
    const globalAdmin = await prisma.user.upsert({
      where: { email: 'admin@lubcron.com' },
      update: {
        password: supervisorHash,
        name: 'ADMINISTRADOR GLOBAL'
      },
      create: {
        email: 'admin@lubcron.com',
        name: 'ADMINISTRADOR GLOBAL',
        password: supervisorHash,
        role: 'SUPER',
        tenantId: globalTenant.id
      }
    });

    // 4. Create standard demo tenant
    console.log('[Setup Service] Semeando Tenant de Demonstração...');
    const demoTenant = await prisma.tenant.upsert({
      where: { id: 'demo-tenant' },
      update: {},
      create: {
        id: 'demo-tenant',
        name: 'Lubcron Industrial Demo',
        companyId: 'demo-tenant'
      }
    });

    // 5. Create Rodrigo's admin user
    console.log('[Setup Service] Semeando Usuário Rodrigo...');
    const mainUser = await prisma.user.upsert({
      where: { email: 'contato@lubcron.com' },
      update: {
        password: demoUserHash
      },
      create: {
        email: 'contato@lubcron.com',
        name: 'RODRIGO L. C. AGUIAR',
        password: demoUserHash,
        role: 'ADMIN',
        tenantId: demoTenant.id
      }
    });

    // 6. Seed first lubricants to fulfill relation mapping (foreign keys)
    console.log('[Setup Service] Semeando lubrificantes iniciais...');
    const lube1 = await prisma.lubricant.upsert({
      where: { id: 'lube-mobil-xhp222' },
      update: {},
      create: {
        id: 'lube-mobil-xhp222',
        name: 'Mobilgrease XHP 222',
        type: 'GREASE',
        manufacturer: 'Mobil',
        pricePerUnit: 45.0,
        tenantId: demoTenant.id
      }
    });

    const lube2 = await prisma.lubricant.upsert({
      where: { id: 'lube-mobil-gear600' },
      update: {},
      create: {
        id: 'lube-mobil-gear600',
        name: 'Mobil Gear Oil 600 XP 220',
        type: 'OIL',
        manufacturer: 'Mobil',
        pricePerUnit: 85.0,
        tenantId: demoTenant.id
      }
    });

    // 7. Ensure default asset hierarchical structure exists for the demo tenant
    const areaCount = await prisma.area.count({ where: { tenantId: demoTenant.id } });
    let areaDetail = null;
    let equipmentDetail = null;
    let pt1 = null;
    let pt2 = null;

    if (areaCount === 0) {
      console.log('[Setup Service] Estruturando hierarquia inicial para planta demo...');
      areaDetail = await prisma.area.create({
        data: {
          name: 'Planta Industrial A - Siderurgia',
          tenantId: demoTenant.id
        }
      });

      equipmentDetail = await prisma.equipment.create({
        data: {
          name: 'Prensa Hidráulica PH-500',
          tag: 'TAG-PH500',
          areaId: areaDetail.id,
          tenantId: demoTenant.id
        }
      });

      pt1 = await prisma.lubricationPoint.create({
        data: {
          name: 'Mancal do Motor Principal (Graxa Azul)',
          lubricantId: lube1.id,
          quantity: 15.0,
          quantityUnit: 'g',
          frequencyDays: 15,
          duration: '00:20',
          operationState: 'EM_OPERACAO',
          requiresDeenergization: false,
          equipmentId: equipmentDetail.id,
          tenantId: demoTenant.id
        }
      });

      pt2 = await prisma.lubricationPoint.create({
        data: {
          name: 'Redutor de Velocidade S-12 (Troca total)',
          lubricantId: lube2.id,
          quantity: 5.5,
          quantityUnit: 'l',
          frequencyDays: 180,
          duration: '01:30',
          operationState: 'PARADO',
          requiresDeenergization: true,
          equipmentId: equipmentDetail.id,
          tenantId: demoTenant.id
        }
      });
    }

    console.log('[Setup Service] Semeamento executado com absoluto sucesso!');
    return {
      globalTenant,
      globalAdmin,
      demoTenant,
      demoUser: mainUser,
      createdDemoAssets: areaCount === 0 ? { areaDetail, equipmentDetail, pt1, pt2 } : 'Already exists'
    };
  }

  /**
   * Resets the entire relational database for dev setups.
   */
  async cleanDatabaseSchema() {
    console.warn('[Setup Service] Limpando registros do banco...');
    await prisma.execution.deleteMany({});
    await prisma.taskAction.deleteMany({});
    await prisma.equipmentAlert.deleteMany({});
    await prisma.alertLogEntry.deleteMany({});
    await prisma.supportTicket.deleteMany({});
    await prisma.lubricationPoint.deleteMany({});
    await prisma.equipment.deleteMany({});
    await prisma.area.deleteMany({});
    await prisma.lubricant.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.tenant.deleteMany({});
    return { status: 'Database cleared completely' };
  }
}

module.exports = new DatabaseSetupService();
