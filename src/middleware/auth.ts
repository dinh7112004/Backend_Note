import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import JWT_SECRET from '../utils/jwt';

export interface AuthRequest extends Request {
  userId?: number;
  guestId?: string;
}

const attachGuestId = (req: AuthRequest) => {
  const guestHeader = req.headers['x-guest-id'];
  const guestId = Array.isArray(guestHeader) ? guestHeader[0] : guestHeader;
  if (guestId && /^[a-zA-Z0-9_-]{8,80}$/.test(guestId)) {
    req.guestId = guestId;
  }
};

export const authenticateToken = (req: AuthRequest, res: Response, next: NextFunction) => {
  attachGuestId(req);
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Truy cập bị từ chối. Không tìm thấy token.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as unknown as { userId: number };
    req.userId = decoded.userId;
    return next();
  } catch (error) {
    return res.status(403).json({ error: 'Token không hợp lệ hoặc đã hết hạn.' });
  }
};

export const optionalAuthenticateToken = (req: AuthRequest, _res: Response, next: NextFunction) => {
  attachGuestId(req);
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as unknown as { userId: number };
    req.userId = decoded.userId;
    return next();
  } catch (error) {
    return _res.status(403).json({ error: 'Token không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
  }
};

export const requireOwner = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.userId || req.guestId) {
    return next();
  }

  return res.status(400).json({ error: 'Thiếu mã thiết bị guest. Vui lòng khởi động lại ứng dụng.' });
};
