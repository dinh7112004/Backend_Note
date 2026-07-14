import { Router, Response } from 'express';
import prisma from '../prisma';
import { optionalAuthenticateToken, requireOwner, AuthRequest } from '../middleware/auth';
import { isPremiumActive } from '../utils/premium';

const router = Router();

const FREE_BOOK_LIMIT = 10;
const FREE_PERSON_LIMIT = 100;
const BOOK_TYPES = new Set(['receive', 'send']);
const CATEGORY_IDS = new Set(['wedding', 'funeral', 'visit_sick', 'sickness', 'holiday', 'gift', 'housewarming', 'charity', 'loan', 'other']);

const isNonEmptyString = (value: unknown, maxLength = 255) => {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength;
};

const optionalString = (value: unknown, maxLength = 500) => {
  return value === undefined || value === null || (typeof value === 'string' && value.length <= maxLength);
};

const isValidAmount = (value: unknown) => {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return false;
  }

  const normalized = String(value).replace(/\./g, '').trim();
  return /^\d+$/.test(normalized) && Number(normalized) > 0;
};

const sanitizeAmount = (value: unknown) => String(value).replace(/\./g, '').trim();

const validateBookPayload = ({ type, categoryId, name, date, location, notes }: any) => {
  if (!BOOK_TYPES.has(type)) {
    return 'Loại sổ không hợp lệ.';
  }

  if (!CATEGORY_IDS.has(categoryId)) {
    return 'Danh mục sổ không hợp lệ.';
  }

  if (!isNonEmptyString(name, 120)) {
    return 'Tên sổ không hợp lệ hoặc quá dài.';
  }

  if (!isNonEmptyString(date, 30)) {
    return 'Ngày tháng không hợp lệ.';
  }

  if (!optionalString(location, 200) || !optionalString(notes, 500)) {
    return 'Địa điểm hoặc ghi chú quá dài.';
  }

  return null;
};

const validatePersonPayload = ({ name, amount, address, relationship, phoneNumber, notes }: any) => {
  if (!isNonEmptyString(name, 120)) {
    return 'Tên người gửi/nhận không hợp lệ hoặc quá dài.';
  }

  if (!isValidAmount(amount)) {
    return 'Số tiền không hợp lệ.';
  }

  if (!optionalString(address, 250) || !optionalString(relationship, 80) || !optionalString(phoneNumber, 30) || !optionalString(notes, 500)) {
    return 'Thông tin người gửi/nhận quá dài.';
  }

  return null;
};

const ownerFilter = (req: AuthRequest) => {
  if (req.userId) {
    return { userId: req.userId };
  }

  return { userId: null, guestId: req.guestId };
};

const isPremiumUser = async (userId?: number) => {
  if (!userId) {
    return false;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isPremium: true, premiumPlan: true, premiumExpiresAt: true },
  });

  return isPremiumActive(user);
};

const getActiveBookCount = (req: AuthRequest) => {
  return prisma.book.count({
    where: {
      ...ownerFilter(req),
      deleted: false,
    },
  });
};

const getActivePersonCount = (req: AuthRequest) => {
  return prisma.person.count({
    where: {
      book: {
        ...ownerFilter(req),
        deleted: false,
      },
    },
  });
};

const findOwnedBook = (req: AuthRequest, bookId: number) => {
  return prisma.book.findFirst({
    where: {
      id: bookId,
      ...ownerFilter(req),
    },
  });
};

const isOwnedPerson = (req: AuthRequest, person: { book: { userId: number | null; guestId: string | null } } | null) => {
  if (!person) {
    return false;
  }

  if (req.userId) {
    return person.book.userId === req.userId;
  }

  return !!req.guestId && person.book.userId === null && person.book.guestId === req.guestId;
};

const sendFreeLimitError = (
  res: Response,
  message = 'Bạn đã đạt giới hạn miễn phí. Vui lòng nâng cấp Premium để tiếp tục.'
) => {
  return res.status(403).json({
    code: 'FREE_LIMIT_REACHED',
    message,
  });
};

// Áp dụng middleware giải mã token tùy chọn cho tất cả các route của Book
router.use(optionalAuthenticateToken as any);
router.use(requireOwner as any);

// GET /api/books - Lấy danh sách toàn bộ sổ kèm theo danh sách người trong sổ, ghim lên đầu
router.get('/', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const books = await prisma.book.findMany({
      where: {
        deleted: false,
        ...ownerFilter(req),
      },
      include: {
        people: true,
      },
      orderBy: [
        { pinned: 'desc' },
        { createdAt: 'desc' },
      ],
    });
    return res.json(books);
  } catch (error) {
    console.error('Lỗi khi lấy danh sách sổ:', error);
    return res.status(500).json({ message: 'Lỗi server khi lấy danh sách sổ' });
  }
});

// POST /api/books - Tạo một cuốn sổ mới
router.post('/', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const { type, categoryId, name, date, location, notes } = req.body;

    const validationError = validateBookPayload({ type, categoryId, name, date, location, notes });
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    if (!(await isPremiumUser(req.userId))) {
      const activeBookCount = await getActiveBookCount(req);
      if (activeBookCount >= FREE_BOOK_LIMIT) {
        return sendFreeLimitError(
          res,
          `Bạn đã đạt giới hạn ${FREE_BOOK_LIMIT} sổ miễn phí. Vui lòng nâng cấp Premium để tạo thêm sổ.`
        );
      }
    }

    const newBook = await prisma.book.create({
      data: {
        type,
        categoryId,
        name: name.trim(),
        date: date.trim(),
        location: location?.trim() || null,
        notes: notes?.trim() || null,
        userId: req.userId || null,
        guestId: req.userId ? null : req.guestId,
      },
      include: {
        people: true,
      },
    });

    return res.status(201).json(newBook);
  } catch (error) {
    console.error('Lỗi khi tạo sổ mới:', error);
    return res.status(500).json({ message: 'Lỗi server khi tạo sổ mới' });
  }
});

// PATCH /api/books/:bookId/pin - Ghim / Bỏ ghim cuốn sổ
router.patch('/:bookId/pin', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const bookId = parseInt(req.params.bookId, 10);

    if (isNaN(bookId)) {
      return res.status(400).json({ message: 'ID cuốn sổ không hợp lệ' });
    }

    const book = await findOwnedBook(req, bookId);

    if (!book) {
      return res.status(404).json({ message: 'Không tìm thấy cuốn sổ' });
    }

    const updatedBook = await prisma.book.update({
      where: { id: bookId },
      data: {
        pinned: !book.pinned,
      },
      include: {
        people: true,
      },
    });

    return res.json(updatedBook);
  } catch (error) {
    console.error('Lỗi khi ghim/bỏ ghim sổ:', error);
    return res.status(500).json({ message: 'Lỗi server khi ghim/bỏ ghim sổ' });
  }
});

// PUT /api/books/:bookId - Chỉnh sửa thông tin cuốn sổ
router.put('/:bookId', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const bookId = parseInt(req.params.bookId, 10);
    const { name, date, location, notes } = req.body;

    if (isNaN(bookId)) {
      return res.status(400).json({ message: 'ID cuốn sổ không hợp lệ' });
    }

    if (!isNonEmptyString(name, 120) || !isNonEmptyString(date, 30) || !optionalString(location, 200) || !optionalString(notes, 500)) {
      return res.status(400).json({ message: 'Thông tin sổ không hợp lệ.' });
    }

    // Đảm bảo cuốn sổ thuộc quyền sở hữu của user
    const book = await findOwnedBook(req, bookId);

    if (!book) {
      return res.status(404).json({ message: 'Không tìm thấy cuốn sổ của bạn' });
    }

    const updatedBook = await prisma.book.update({
      where: { id: bookId },
      data: {
        name: name.trim(),
        date: date.trim(),
        location: location?.trim() || null,
        notes: notes?.trim() || null,
      },
      include: {
        people: true,
      },
    });

    return res.json(updatedBook);
  } catch (error) {
    console.error('Lỗi khi cập nhật thông tin sổ:', error);
    return res.status(500).json({ message: 'Lỗi server khi cập nhật thông tin sổ' });
  }
});

// GET /api/books/trash - Lấy danh sách sổ trong thùng rác
router.get('/trash', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const books = await prisma.book.findMany({
      where: {
        deleted: true,
        ...ownerFilter(req),
      },
      include: {
        people: true,
      },
      orderBy: {
        updatedAt: 'desc',
      },
    });
    return res.json(books);
  } catch (error) {
    console.error('Lỗi khi lấy danh sách thùng rác:', error);
    return res.status(500).json({ message: 'Lỗi server khi lấy danh sách thùng rác' });
  }
});

// DELETE /api/books/trash/empty - Dọn sạch thùng rác (xóa vĩnh viễn toàn bộ sổ đã xóa tạm)
router.delete('/trash/empty', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    await prisma.book.deleteMany({
      where: {
        deleted: true,
        ...ownerFilter(req),
      },
    });
    return res.json({ message: 'Đã dọn sạch thùng rác thành công' });
  } catch (error) {
    console.error('Lỗi khi dọn sạch thùng rác:', error);
    return res.status(500).json({ message: 'Lỗi server khi dọn sạch thùng rác' });
  }
});

// POST /api/books/:bookId/restore - Khôi phục cuốn sổ từ thùng rác
router.post('/:bookId/restore', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const bookId = parseInt(req.params.bookId, 10);
    if (isNaN(bookId)) {
      return res.status(400).json({ message: 'ID cuốn sổ không hợp lệ' });
    }

    const book = await findOwnedBook(req, bookId);

    if (!book) {
      return res.status(404).json({ message: 'Không tìm thấy cuốn sổ của bạn' });
    }

    if (!book.deleted) {
      return res.json(book);
    }

    if (!(await isPremiumUser(req.userId))) {
      const activeBookCount = await getActiveBookCount(req);
      if (activeBookCount >= FREE_BOOK_LIMIT) {
        return sendFreeLimitError(
          res,
          `Bạn đã đạt giới hạn ${FREE_BOOK_LIMIT} sổ miễn phí. Vui lòng nâng cấp Premium để khôi phục thêm sổ.`
        );
      }
    }

    const updatedBook = await prisma.book.update({
      where: { id: bookId },
      data: {
        deleted: false,
      },
      include: {
        people: true,
      },
    });
    return res.json(updatedBook);
  } catch (error) {
    console.error('Lỗi khi khôi phục sổ:', error);
    return res.status(500).json({ message: 'Lỗi server khi khôi phục sổ' });
  }
});

// DELETE /api/books/:bookId/permanent - Xóa vĩnh viễn cuốn sổ khỏi database
router.delete('/:bookId/permanent', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const bookId = parseInt(req.params.bookId, 10);
    if (isNaN(bookId)) {
      return res.status(400).json({ message: 'ID cuốn sổ không hợp lệ' });
    }

    const book = await findOwnedBook(req, bookId);

    if (!book) {
      return res.status(404).json({ message: 'Không tìm thấy cuốn sổ của bạn' });
    }

    await prisma.book.delete({
      where: { id: bookId },
    });
    return res.json({ message: 'Đã xóa vĩnh viễn cuốn sổ thành công' });
  } catch (error) {
    console.error('Lỗi khi xóa vĩnh viễn sổ:', error);
    return res.status(500).json({ message: 'Lỗi server khi xóa vĩnh viễn sổ' });
  }
});

// DELETE /api/books/:bookId - Dời cuốn sổ vào thùng rác (soft delete)
router.delete('/:bookId', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const bookId = parseInt(req.params.bookId, 10);

    if (isNaN(bookId)) {
      return res.status(400).json({ message: 'ID cuốn sổ không hợp lệ' });
    }

    const book = await findOwnedBook(req, bookId);

    if (!book) {
      return res.status(404).json({ message: 'Không tìm thấy cuốn sổ của bạn' });
    }

    await prisma.book.update({
      where: { id: bookId },
      data: {
        deleted: true,
        pinned: false,
      },
    });

    return res.json({ message: 'Dời cuốn sổ vào thùng rác thành công' });
  } catch (error) {
    console.error('Lỗi khi xóa sổ (soft delete):', error);
    return res.status(500).json({ message: 'Lỗi server khi xóa sổ' });
  }
});

// POST /api/books/:bookId/people - Thêm người gửi vào cuốn sổ
router.post('/:bookId/people', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const bookId = parseInt(req.params.bookId, 10);
    const { name, amount, address, relationship, phoneNumber, notes } = req.body;

    if (isNaN(bookId)) {
      return res.status(400).json({ message: 'ID cuốn sổ không hợp lệ' });
    }

    const validationError = validatePersonPayload({ name, amount, address, relationship, phoneNumber, notes });
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    // Kiểm tra xem cuốn sổ có thuộc quyền sở hữu không
    const book = await findOwnedBook(req, bookId);

    if (!book) {
      return res.status(404).json({ message: 'Không tìm thấy cuốn sổ hoặc bạn không có quyền sở hữu' });
    }

    if (book.deleted) {
      return res.status(400).json({ message: 'Không thể thêm người vào cuốn sổ đã bị xóa' });
    }

    if (!(await isPremiumUser(req.userId))) {
      const activePersonCount = await getActivePersonCount(req);
      if (activePersonCount >= FREE_PERSON_LIMIT) {
        return sendFreeLimitError(
          res,
          `Bạn đã đạt giới hạn ${FREE_PERSON_LIMIT} người miễn phí trong ${FREE_BOOK_LIMIT} sổ. Vui lòng nâng cấp Premium để thêm người.`
        );
      }
    }

    const newPerson = await prisma.person.create({
      data: {
        name: name.trim(),
        amount: sanitizeAmount(amount),
        address: address?.trim() || null,
        relationship: relationship?.trim() || null,
        phoneNumber: phoneNumber?.trim() || null,
        notes: notes?.trim() || null,
        bookId,
      },
    });

    return res.status(201).json(newPerson);
  } catch (error) {
    console.error('Lỗi khi thêm người vào sổ:', error);
    return res.status(500).json({ message: 'Lỗi server khi thêm người vào sổ' });
  }
});

// POST /api/books/:bookId/people/bulk - Thêm hàng loạt người gửi vào cuốn sổ
router.post('/:bookId/people/bulk', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const bookId = parseInt(req.params.bookId, 10);
    const { people } = req.body;

    if (isNaN(bookId)) {
      return res.status(400).json({ message: 'ID cuốn sổ không hợp lệ' });
    }

    if (!people || !Array.isArray(people) || people.length === 0) {
      return res.status(400).json({ message: 'Danh sách người gửi không hợp lệ hoặc rỗng' });
    }

    if (people.length > 500) {
      return res.status(400).json({ message: 'Danh sách nhập nhanh quá lớn.' });
    }

    const invalidPerson = people.find((p: any) => validatePersonPayload(p));
    if (invalidPerson) {
      return res.status(400).json({ message: validatePersonPayload(invalidPerson) || 'Danh sách người gửi không hợp lệ.' });
    }

    // Kiểm tra xem cuốn sổ có thuộc quyền sở hữu không
    const book = await findOwnedBook(req, bookId);

    if (!book) {
      return res.status(404).json({ message: 'Không tìm thấy cuốn sổ hoặc bạn không có quyền sở hữu' });
    }

    if (book.deleted) {
      return res.status(400).json({ message: 'Không thể thêm người vào cuốn sổ đã bị xóa' });
    }

    if (!(await isPremiumUser(req.userId))) {
      const activePersonCount = await getActivePersonCount(req);
      if (activePersonCount + people.length > FREE_PERSON_LIMIT) {
        const remaining = Math.max(FREE_PERSON_LIMIT - activePersonCount, 0);
        return sendFreeLimitError(
          res,
          `Bạn chỉ còn thêm được ${remaining} người trong gói miễn phí. Vui lòng nâng cấp Premium để thêm nhiều hơn.`
        );
      }
    }

    const newPeople = await prisma.person.createMany({
      data: people.map((p: any) => ({
        name: p.name.trim(),
        amount: sanitizeAmount(p.amount),
        address: p.address?.trim() || null,
        relationship: p.relationship?.trim() || null,
        phoneNumber: p.phoneNumber?.trim() || null,
        notes: p.notes?.trim() || null,
        bookId,
      })),
    });

    return res.status(201).json({ count: newPeople.count });
  } catch (error) {
    console.error('Lỗi khi thêm danh sách người gửi hàng loạt:', error);
    return res.status(500).json({ message: 'Lỗi server khi thêm danh sách người gửi hàng loạt' });
  }
});

// PUT /api/books/people/:personId - Chỉnh sửa thông tin người gửi
router.put('/people/:personId', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const personId = parseInt(req.params.personId, 10);
    const { name, amount, address, relationship, phoneNumber, notes } = req.body;

    if (isNaN(personId)) {
      return res.status(400).json({ message: 'ID người gửi không hợp lệ' });
    }

    const validationError = validatePersonPayload({ name, amount, address, relationship, phoneNumber, notes });
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    // Tìm person và kiểm tra quyền sở hữu của Book chứa person đó
    const person = await prisma.person.findUnique({
      where: { id: personId },
      include: { book: true },
    });

    if (!isOwnedPerson(req, person)) {
      return res.status(403).json({ message: 'Không tìm thấy thông tin hoặc bạn không có quyền thao tác' });
    }

    const updatedPerson = await prisma.person.update({
      where: { id: personId },
      data: {
        name: name.trim(),
        amount: sanitizeAmount(amount),
        address: address?.trim() || null,
        relationship: relationship?.trim() || null,
        phoneNumber: phoneNumber?.trim() || null,
        notes: notes?.trim() || null,
      },
    });

    return res.json(updatedPerson);
  } catch (error) {
    console.error('Lỗi khi cập nhật người gửi:', error);
    return res.status(500).json({ message: 'Lỗi server khi cập nhật người gửi' });
  }
});

// DELETE /api/books/people/:personId - Xóa người gửi khỏi sổ
router.delete('/people/:personId', async (req: AuthRequest, res: Response): Promise<any> => {
  try {
    const personId = parseInt(req.params.personId, 10);

    if (isNaN(personId)) {
      return res.status(400).json({ message: 'ID người gửi không hợp lệ' });
    }

    // Tìm person và kiểm tra quyền sở hữu của Book chứa person đó
    const person = await prisma.person.findUnique({
      where: { id: personId },
      include: { book: true },
    });

    if (!isOwnedPerson(req, person)) {
      return res.status(403).json({ message: 'Không tìm thấy thông tin hoặc bạn không có quyền thao tác' });
    }

    await prisma.person.delete({
      where: { id: personId },
    });

    return res.json({ message: 'Xóa người gửi khỏi sổ thành công' });
  } catch (error) {
    console.error('Lỗi khi xóa người gửi khỏi sổ:', error);
    return res.status(500).json({ message: 'Lỗi server khi xóa người gửi khỏi sổ' });
  }
});

export default router;
