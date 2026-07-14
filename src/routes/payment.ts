import { Router, Response } from 'express';
import { randomInt } from 'crypto';
import { PayOS } from '@payos/node';
import { Prisma } from '@prisma/client';
import prisma from '../prisma';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { getPremiumExpiresAt, isPremiumActive } from '../utils/premium';

const router = Router();

const payos = new PayOS({
  clientId: process.env.PAYOS_CLIENT_ID || '',
  apiKey: process.env.PAYOS_API_KEY || '',
  checksumKey: process.env.PAYOS_CHECKSUM_KEY || ''
});

// Mức giá tương ứng của các gói Premium
const PLAN_PRICES: Record<string, number> = {
  monthly: 49000,
  yearly: 149000,
  lifetime: 495000,
};

const PLAN_NAMES: Record<string, string> = {
  monthly: 'Gói Hàng tháng',
  yearly: 'Gói Hàng năm',
  lifetime: 'Gói Trọn đời',
};

const createOrderCode = () => {
  return randomInt(1, 2147483647);
};

const createUniquePaymentOrder = async (userId: number, plan: string, amount: number, description: string) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const orderCode = createOrderCode();
    try {
      return await prisma.paymentOrder.create({
        data: {
          orderCode,
          userId,
          plan,
          amount,
          description,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        continue;
      }
      throw error;
    }
  }

  throw new Error('Không thể tạo mã đơn hàng duy nhất. Vui lòng thử lại.');
};

const getPlanFromCode = (planCode?: string) => {
  if (planCode === 'M') return 'monthly';
  if (planCode === 'Y') return 'yearly';
  if (planCode === 'L') return 'lifetime';
  return null;
};

const parsePremiumDescription = (description?: string | null) => {
  const match = description?.match(/SLNPREMIUM(\d+)([MYL])/);
  const userId = match?.[1] ? parseInt(match[1], 10) : null;
  const plan = getPlanFromCode(match?.[2]);

  if (!userId || !plan) {
    return null;
  }

  return { userId, plan };
};

const verifyPremiumAmount = (plan: string, amount: number) => {
  return PLAN_PRICES[plan] === amount;
};

const markOrderPaidAndUpgrade = async (order: {
  id: number;
  userId: number;
  plan: string;
  amount: number;
  status: string;
}) => {
  if (order.status === 'PAID') {
    return;
  }

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: order.userId },
      select: { isPremium: true, premiumPlan: true, premiumExpiresAt: true },
    });

    const baseDate = user && isPremiumActive(user) && user.premiumExpiresAt && order.plan !== 'lifetime'
      ? user.premiumExpiresAt
      : new Date();

    await tx.user.update({
      where: { id: order.userId },
      data: {
        isPremium: true,
        premiumPlan: order.plan,
        premiumExpiresAt: getPremiumExpiresAt(order.plan, baseDate),
      },
    });

    await tx.paymentOrder.update({
      where: { id: order.id },
      data: {
        status: 'PAID',
        paidAt: new Date(),
      },
    });
  });
};

// POST /api/payment/create-link - Tạo liên kết thanh toán PayOS VietQR
router.post('/create-link', authenticateToken as any, async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const userId = req.userId;
    const { plan } = req.body;

    if (!userId) {
      return res.status(401).json({ error: 'Người dùng chưa đăng nhập.' });
    }

    if (!plan || !PLAN_PRICES[plan]) {
      return res.status(400).json({ error: 'Gói đăng ký không hợp lệ.' });
    }

    const price = PLAN_PRICES[plan];
    const planName = PLAN_NAMES[plan];

    // PayOS giới hạn description không có dấu cách, ký tự đặc biệt, max 25 ký tự
    const description = `SLNPREMIUM${userId}${plan[0].toUpperCase()}`.substring(0, 25);
    const order = await createUniquePaymentOrder(userId, plan, price, description);

    // Dựng payload gửi PayOS
    const paymentData = {
      orderCode: order.orderCode,
      amount: price,
      description,
      items: [
        {
          name: planName,
          quantity: 1,
          price: price,
        },
      ],
      // Link demo/return khi thực hiện trên web/app
      returnUrl: 'https://solenghia.com/payment/success',
      cancelUrl: 'https://solenghia.com/payment/cancel',
    };

    try {
      const paymentLinkRes = await payos.paymentRequests.create(paymentData);

      await prisma.paymentOrder.update({
        where: { id: order.id },
        data: {
          checkoutUrl: paymentLinkRes.checkoutUrl,
          qrCode: paymentLinkRes.qrCode,
        },
      });

      return res.status(201).json({
        message: 'Tạo liên kết thanh toán thành công.',
        checkoutUrl: paymentLinkRes.checkoutUrl,
        qrCode: paymentLinkRes.qrCode,
        orderCode: order.orderCode,
        amount: price,
        description,
      });
    } catch (error) {
      await prisma.paymentOrder.update({
        where: { id: order.id },
        data: { status: 'FAILED' },
      }).catch(() => undefined);
      throw error;
    }
  } catch (error: any) {
    console.error('Lỗi tạo liên kết thanh toán PayOS:', error);
    return res.status(500).json({ error: error.message || 'Lỗi server khi tạo liên kết thanh toán.' });
  }
});

// GET /api/payment/status/:orderCode - Polling kiểm tra trạng thái đơn hàng
router.get('/status/:orderCode', authenticateToken as any, async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const orderCodeStr = req.params.orderCode;
    const orderCode = parseInt(orderCodeStr);

    if (isNaN(orderCode)) {
      return res.status(400).json({ error: 'Mã đơn hàng không hợp lệ.' });
    }

    const order = await prisma.paymentOrder.findUnique({
      where: { orderCode },
    });

    if (!order || order.userId !== req.userId) {
      return res.status(404).json({ error: 'Không tìm thấy đơn thanh toán thuộc tài khoản hiện tại.' });
    }

    if (order.status === 'PAID') {
      return res.json({ status: 'PAID', message: 'Thanh toán thành công. Tài khoản đã nâng cấp Premium!' });
    }

    const paymentInfo = await payos.paymentRequests.get(orderCode);

    // Nếu trạng thái đơn hàng là PAID (Đã thanh toán)
    if (paymentInfo.status === 'PAID') {
      const paidDescription = paymentInfo.transactions
        .map((transaction) => transaction.description)
        .find((description) => /SLNPREMIUM\d+[MYL]/.test(description));
      const premiumPayment = parsePremiumDescription(paidDescription);
      if (!premiumPayment || premiumPayment.userId !== req.userId || premiumPayment.plan !== order.plan) {
        return res.status(403).json({ error: 'Không thể xác minh đơn thanh toán thuộc tài khoản hiện tại.' });
      }

      if (paymentInfo.amount !== order.amount || !verifyPremiumAmount(order.plan, paymentInfo.amount)) {
        return res.status(400).json({ error: 'Số tiền thanh toán không khớp với gói Premium đã chọn.' });
      }

      await markOrderPaidAndUpgrade(order);
      return res.json({ status: 'PAID', message: 'Thanh toán thành công. Tài khoản đã nâng cấp Premium!' });
    }

    if (order.status !== paymentInfo.status) {
      await prisma.paymentOrder.update({
        where: { id: order.id },
        data: { status: paymentInfo.status },
      });
    }

    return res.json({ status: paymentInfo.status });
  } catch (error: any) {
    console.error('Lỗi kiểm tra trạng thái đơn hàng PayOS:', error);
    return res.status(500).json({ error: 'Lỗi server khi kiểm tra trạng thái thanh toán.' });
  }
});

// POST /api/payment/webhook - Cổng Webhook của PayOS bắn biến động số dư tự động
router.post('/webhook', async (req, res): Promise<any> => {
  try {
    const webhookData = req.body;

    // Xác thực chữ ký webhook từ PayOS để tránh giả mạo payload
    const verifiedData = await payos.webhooks.verify(webhookData);

    // Kiểm tra và lấy thông tin thanh toán thành công
    if (verifiedData) {
      const { description, amount } = verifiedData;
      const orderCode = Number((verifiedData as any).orderCode);
      
      // Phân tích mô tả giao dịch (SLNPREMIUM<userId><planCode>)
      const premiumPayment = parsePremiumDescription(description);
      if (premiumPayment) {
        if (!Number.isFinite(orderCode)) {
          console.warn(`[Webhook PayOS] Thiếu orderCode nên bỏ qua giao dịch. User ID: ${premiumPayment.userId}, gói ${premiumPayment.plan}`);
          return res.json({ success: true });
        }

        const order = await prisma.paymentOrder.findUnique({ where: { orderCode } });

        if (!order || order.userId !== premiumPayment.userId || order.plan !== premiumPayment.plan) {
          console.warn(`[Webhook PayOS] Không tìm thấy đơn thanh toán khớp với giao dịch. User ID: ${premiumPayment.userId}, gói ${premiumPayment.plan}`);
          return res.json({ success: true });
        }

        if (amount !== order.amount || !verifyPremiumAmount(order.plan, amount)) {
          console.warn(`[Webhook PayOS] Bỏ qua giao dịch sai số tiền. User ID: ${premiumPayment.userId}, gói ${premiumPayment.plan}, amount ${amount}`);
          return res.json({ success: true });
        }
        
        await markOrderPaidAndUpgrade(order);
        console.log(`[Webhook PayOS] Đã tự động nâng cấp Premium thành công cho User ID: ${order.userId} với gói ${order.plan} số tiền ${amount}đ`);
      }
    }

    // Luôn trả về HTTP 200 cho PayOS để báo đã nhận webhook thành công
    return res.json({ success: true });
  } catch (error: any) {
    console.error('Lỗi nhận Webhook PayOS:', error);
    // Trả về 200 để tránh PayOS bắn lại liên tục gây quá tải server
    return res.json({ success: false, error: error.message });
  }
});

export default router;
