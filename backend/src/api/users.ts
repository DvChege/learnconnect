import express from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { authenticate, authorize } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

const router = express.Router();
const prisma = new PrismaClient();

// Get current user profile
router.get('/me', authenticate, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        locale: true,
        created_at: true,
      },
    });
    
    if (!user) {
      return next(new AppError('User not found', 404));
    }
    
    res.json(user);
  } catch (error) {
    next(error);
  }
});

// Update current user profile
router.patch(
  '/me',
  authenticate,
  [
    body('name').optional().notEmpty().withMessage('Name cannot be empty'),
    body('phone').optional().isMobilePhone('any').withMessage('Valid phone number is required'),
    body('locale').optional().isIn(['en', 'sw', 'fr']).withMessage('Invalid locale'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { name, phone, locale } = req.body;
      
      // Update user
      const updatedUser = await prisma.user.update({
        where: { id: req.user.id },
        data: {
          ...(name && { name }),
          ...(phone && { phone }),
          ...(locale && { locale }),
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          locale: true,
          created_at: true,
          updated_at: true,
        },
      });
      
      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'UPDATE',
          target: 'USER',
          meta_json: { userId: req.user.id },
        },
      });
      
      res.json({
        message: 'Profile updated successfully',
        user: updatedUser,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Admin: Get all users
router.get('/', authenticate, authorize('ADMIN'), async (req, res, next) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;
    
    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        created_at: true,
      },
      skip,
      take: limit,
      orderBy: {
        created_at: 'desc',
      },
    });
    
    const total = await prisma.user.count();
    
    res.json({
      users,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
});

// Admin: Get user by ID
router.get('/:id', authenticate, authorize('ADMIN'), async (req, res, next) => {
  try {
    const { id } = req.params;
    
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        locale: true,
        created_at: true,
        enrollments: {
          select: {
            id: true,
            course_id: true,
            status: true,
            created_at: true,
            course: {
              select: {
                title: true,
              },
            },
          },
        },
      },
    });
    
    if (!user) {
      return next(new AppError('User not found', 404));
    }
    
    res.json(user);
  } catch (error) {
    next(error);
  }
});

// Admin: Update user
router.patch(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  [
    body('name').optional().notEmpty().withMessage('Name cannot be empty'),
    body('email').optional().isEmail().withMessage('Valid email is required'),
    body('phone').optional().isMobilePhone('any').withMessage('Valid phone number is required'),
    body('role').optional().isIn(['STUDENT', 'TEACHER', 'ADMIN']).withMessage('Invalid role'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { id } = req.params;
      const { name, email, phone, role } = req.body;
      
      // Check if user exists
      const existingUser = await prisma.user.findUnique({
        where: { id },
      });
      
      if (!existingUser) {
        return next(new AppError('User not found', 404));
      }
      
      // Update user
      const updatedUser = await prisma.user.update({
        where: { id },
        data: {
          ...(name && { name }),
          ...(email && { email }),
          ...(phone && { phone }),
          ...(role && { role }),
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          created_at: true,
          updated_at: true,
        },
      });
      
      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'UPDATE',
          target: 'USER',
          meta_json: { userId: id },
        },
      });
      
      res.json({
        message: 'User updated successfully',
        user: updatedUser,
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;