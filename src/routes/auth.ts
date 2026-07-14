import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import prisma from '../prisma';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { getPremiumExpiresAt, toPremiumView } from '../utils/premium';
import JWT_SECRET from '../utils/jwt';

const router = Router();

const getGuestIdFromRequest = (req: Request) => {
  const guestHeader = req.headers['x-guest-id'];
  const guestId = Array.isArray(guestHeader) ? guestHeader[0] : guestHeader;
  if (typeof guestId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(guestId)) {
    return guestId;
  }
  return null;
};

const mergeGuestDataIntoUser = async (
  userId: number,
  guestId?: string | null,
  client: Prisma.TransactionClient | typeof prisma = prisma
) => {
  if (!guestId) {
    return;
  }

  await client.book.updateMany({
    where: {
      userId: null,
      guestId,
    },
    data: {
      userId,
      guestId: null,
    },
  });

  const guestSetting = await client.setting.findUnique({
    where: { guestId },
  });

  if (!guestSetting) {
    return;
  }

  const existingUserSetting = await client.setting.findUnique({
    where: { userId },
  });

  if (existingUserSetting) {
    await client.setting.update({
      where: { id: existingUserSetting.id },
      data: {
        language: guestSetting.language,
        currency: guestSetting.currency,
        dateFormat: guestSetting.dateFormat,
      },
    });
    await client.setting.delete({
      where: { id: guestSetting.id },
    });
    return;
  }

  await client.setting.update({
    where: { id: guestSetting.id },
    data: {
      userId,
      guestId: null,
    },
  });
};

// Đăng ký tài khoản
router.post('/register', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    const guestId = getGuestIdFromRequest(req);

    if (!email || !password) {
      return res.status(400).json({ error: 'Email và mật khẩu không được để trống' });
    }

    // Kiểm tra email tồn tại
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return res.status(400).json({ error: 'Email đã được đăng ký bởi tài khoản khác' });
    }

    // Băm mật khẩu
    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email,
          password: hashedPassword,
        },
      });

      await mergeGuestDataIntoUser(newUser.id, guestId, tx);
      return newUser;
    });

    // Tạo JWT token
    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '7d' });

    return res.status(201).json({
      message: 'Đăng ký thành công',
      token,
      user: { id: user.id, email: user.email, isPremium: false, premiumPlan: null, premiumExpiresAt: null },
    });
  } catch (error) {
    console.error('Lỗi đăng ký:', error);
    return res.status(500).json({ error: 'Có lỗi xảy ra trong quá trình đăng ký' });
  }
});

// Đăng nhập
router.post('/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    const guestId = getGuestIdFromRequest(req);

    if (!email || !password) {
      return res.status(400).json({ error: 'Email và mật khẩu không được để trống' });
    }

    // Tìm user
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return res.status(400).json({ error: 'Email hoặc mật khẩu không chính xác' });
    }

    // Kiểm tra mật khẩu
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(400).json({ error: 'Email hoặc mật khẩu không chính xác' });
    }

    // Tạo JWT token
    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '7d' });

    await mergeGuestDataIntoUser(user.id, guestId);

    const premiumUser = toPremiumView(user);

    return res.json({
      message: 'Đăng nhập thành công',
      token,
      user: {
        id: user.id,
        email: user.email,
        isPremium: premiumUser.isPremium,
        premiumPlan: premiumUser.premiumPlan,
        premiumExpiresAt: premiumUser.premiumExpiresAt,
      },
    });
  } catch (error) {
    console.error('Lỗi đăng nhập:', error);
    return res.status(500).json({ error: 'Có lỗi xảy ra trong quá trình đăng nhập' });
  }
});

// POST /api/auth/merge - Đồng bộ chuyển toàn bộ sổ guest sang tài khoản vừa đăng nhập
router.post('/merge', authenticateToken as any, async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Không xác định được người dùng' });
    }

    if (!req.guestId) {
      return res.json({ message: 'Không có dữ liệu guest cần đồng bộ' });
    }

    await mergeGuestDataIntoUser(userId, req.guestId);

    return res.json({ message: 'Đồng bộ dữ liệu thành công' });
  } catch (error) {
    console.error('Lỗi khi merge dữ liệu:', error);
    return res.status(500).json({ error: 'Lỗi server khi đồng bộ dữ liệu' });
  }
});

// GET /api/auth/me - Lấy thông tin tài khoản hiện tại (để kiểm tra premium)
router.get('/me', authenticateToken as any, async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Chưa đăng nhập' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        isPremium: true,
        premiumPlan: true,
        premiumExpiresAt: true,
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'Không tìm thấy người dùng' });
    }

    const premiumUser = toPremiumView(user);

    return res.json({
      user: {
        id: user.id,
        email: user.email,
        isPremium: premiumUser.isPremium,
        premiumPlan: premiumUser.premiumPlan,
        premiumExpiresAt: premiumUser.premiumExpiresAt,
      },
    });
  } catch (error) {
    console.error('Lỗi lấy thông tin cá nhân:', error);
    return res.status(500).json({ error: 'Lỗi server' });
  }
});

// POST /api/auth/admin/set-premium - Admin cập nhật gói Premium thủ công
router.post('/admin/set-premium', async (req: Request, res: Response): Promise<any> => {
  try {
    const adminSecret = req.headers['x-admin-secret'];
    const secret = Array.isArray(adminSecret) ? adminSecret[0] : adminSecret;

    if (!secret || secret !== JWT_SECRET) {
      return res.status(403).json({ error: 'Không có quyền thực hiện thao tác này.' });
    }

    const { email, plan } = req.body;
    const normalizedPlan = typeof plan === 'string' ? plan.trim() : '';

    if (!email || !normalizedPlan) {
      return res.status(400).json({ error: 'Thiếu email hoặc gói Premium.' });
    }

    if (!['monthly', 'yearly', 'lifetime'].includes(normalizedPlan)) {
      return res.status(400).json({ error: 'Gói Premium không hợp lệ.' });
    }

    const user = await prisma.user.update({
      where: { email: String(email).trim().toLowerCase() },
      data: {
        isPremium: true,
        premiumPlan: normalizedPlan,
        premiumExpiresAt: getPremiumExpiresAt(normalizedPlan),
      },
      select: {
        id: true,
        email: true,
        isPremium: true,
        premiumPlan: true,
        premiumExpiresAt: true,
      },
    });

    return res.json({ message: 'Cập nhật Premium thành công.', user });
  } catch (error: any) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    }

    console.error('Lỗi cập nhật Premium thủ công:', error);
    return res.status(500).json({ error: 'Có lỗi xảy ra khi cập nhật Premium.' });
  }
});

export default router;
