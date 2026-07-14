import { Router } from 'express';
import prisma from '../prisma';
import { optionalAuthenticateToken, requireOwner, AuthRequest } from '../middleware/auth';

const router = Router();
router.use(optionalAuthenticateToken as any);
router.use(requireOwner as any);

const settingOwnerWhere = (req: AuthRequest) => {
  if (req.userId) {
    return { userId: req.userId };
  }

  return { userId: null, guestId: req.guestId };
};

const settingOwnerData = (req: AuthRequest) => {
  if (req.userId) {
    return { userId: req.userId, guestId: null };
  }

  return { userId: null, guestId: req.guestId };
};

// GET /api/settings - Lấy cấu hình cài đặt hiện tại
router.get('/', async (req: AuthRequest, res) => {
  try {
    let setting = await prisma.setting.findFirst({
      where: settingOwnerWhere(req),
    });
    
    // Nếu chưa có cài đặt nào, tạo mặc định
    if (!setting) {
      setting = await prisma.setting.create({
        data: {
          language: 'Tiếng Việt',
          currency: 'đ',
          dateFormat: 'dd/mm/yyyy',
          ...settingOwnerData(req),
        },
      });
    }
    
    res.json(setting);
  } catch (error) {
    console.error('Lỗi khi lấy cài đặt:', error);
    res.status(500).json({ error: 'Không thể lấy cấu hình cài đặt.' });
  }
});

// POST /api/settings - Cập nhật cấu hình cài đặt
router.post('/', async (req: AuthRequest, res) => {
  const { language, currency, dateFormat } = req.body;
  try {
    let setting = await prisma.setting.findFirst({
      where: settingOwnerWhere(req),
    });

    if (!setting) {
      // Nếu chưa có, tạo mới
      setting = await prisma.setting.create({
        data: {
          language: language || 'Tiếng Việt',
          currency: currency || 'đ',
          dateFormat: dateFormat || 'dd/mm/yyyy',
          ...settingOwnerData(req),
        },
      });
    } else {
      // Nếu đã có, cập nhật bản ghi đó
      setting = await prisma.setting.update({
        where: { id: setting.id },
        data: {
          language: language !== undefined ? language : setting.language,
          currency: currency !== undefined ? currency : setting.currency,
          dateFormat: dateFormat !== undefined ? dateFormat : setting.dateFormat,
        },
      });
    }

    res.json(setting);
  } catch (error) {
    console.error('Lỗi khi cập nhật cài đặt:', error);
    res.status(500).json({ error: 'Không thể cập nhật cấu hình cài đặt.' });
  }
});

// DELETE /api/settings - Xóa cấu hình hiện tại khi người dùng reset dữ liệu
router.delete('/', async (req: AuthRequest, res) => {
  try {
    const setting = await prisma.setting.findFirst({
      where: settingOwnerWhere(req),
    });

    if (setting) {
      await prisma.setting.delete({
        where: { id: setting.id },
      });
    }

    res.json({ message: 'Đã xóa cấu hình cài đặt.' });
  } catch (error) {
    console.error('Lỗi khi xóa cài đặt:', error);
    res.status(500).json({ error: 'Không thể xóa cấu hình cài đặt.' });
  }
});

export default router;
