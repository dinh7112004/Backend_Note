import { Router, Response } from 'express';
import prisma from '../prisma';
import { authenticateToken, AuthRequest } from '../middleware/auth';

const router = Router();

// POST /api/feedback - Lưu đánh giá góp ý của người dùng (Yêu cầu đăng nhập)
router.post('/', authenticateToken as any, async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const { rating, comment } = req.body;
    
    if (rating === undefined || typeof rating !== 'number' || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Số sao đánh giá phải từ 1 đến 5 sao.' });
    }

    if (!comment || !comment.trim()) {
      return res.status(400).json({ error: 'Nội dung nhận xét không được để trống.' });
    }

    const feedback = await prisma.feedback.create({
      data: {
        rating,
        comment: comment || null,
        userId: req.userId,
      },
    });

    return res.status(201).json({
      message: 'Gửi đánh giá thành công. Cảm ơn phản hồi của bạn!',
      feedback,
    });
  } catch (error) {
    console.error('Lỗi gửi đánh giá:', error);
    return res.status(500).json({ error: 'Lỗi server khi gửi đánh giá.' });
  }
});

export default router;
