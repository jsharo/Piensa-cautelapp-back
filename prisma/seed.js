const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const prisma = new PrismaClient();

async function main() {
  const hashedPassword = await bcrypt.hash('123456', 10);
  await prisma.usuario.upsert({
    where: { email: 'cuidador@demo.local' },
    update: {
      nombre: 'Cuidador Demo',
      nombre_usuario: 'cuidador_demo',
      telefono: '+593999000001',
      contrasena: hashedPassword,
      especialidad: 'Cuidador',
    },
    create: {
      nombre: 'Cuidador Demo',
      nombre_usuario: 'cuidador_demo',
      email: 'cuidador@demo.local',
      telefono: '+593999000001',
      contrasena: hashedPassword,
      especialidad: 'Cuidador',
    },
  });

  console.log('Seed completado');
  console.log('Email: cuidador@demo.local');
  console.log('Password: 123456');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
