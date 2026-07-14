import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { getPremiumExpiresAt } from './utils/premium';

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('Dinh2004', 10);
  
  const testAccounts = [
    { email: 'dinh1@gmail.com', plan: 'monthly' },
    { email: 'dinh2@gmail.com', plan: 'yearly' },
    { email: 'dinh3@gmail.com', plan: 'lifetime' },
  ];

  console.log('Bắt đầu tạo tài khoản test...');

  for (const account of testAccounts) {
    const premiumExpiresAt = getPremiumExpiresAt(account.plan);
    const user = await prisma.user.upsert({
      where: { email: account.email },
      update: {
        password: passwordHash,
        isPremium: true,
        premiumPlan: account.plan,
        premiumExpiresAt,
      },
      create: {
        email: account.email,
        password: passwordHash,
        isPremium: true,
        premiumPlan: account.plan,
        premiumExpiresAt,
      },
    });
    console.log(`- Đã tạo/cập nhật: ${user.email} | Gói: ${user.premiumPlan} | Hết hạn: ${user.premiumExpiresAt?.toISOString() || 'không bao giờ'}`);
  }

  console.log('Tạo tài khoản test hoàn tất! 🎉');
}

main()
  .catch((e) => {
    console.error('Lỗi khi chạy seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
