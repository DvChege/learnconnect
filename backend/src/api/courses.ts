import express from 'express';
import { body, query, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { authenticate, authorize } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

const router = express.Router();
const prisma = new PrismaClient();

// Get all courses (public)
router.get('/', async (req, res, next) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;
    const search = req.query.search as string;
    const tag = req.query.tag as string;
    
    // Build filter conditions
    const where: any = {
      visibility: 'PUBLIC',
    };
    
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }
    
    // In a real app, you would have a tags relation
    // For now, we'll skip tag filtering
    
    const courses = await prisma.course.findMany({
      where,
      select: {
        id: true,
        title: true,
        description: true,
        price_cents: true,
        currency: true,
        created_at: true,
        // Include lesson count
        _count: {
          select: {
            lessons: true,
          },
        },
      },
      skip,
      take: limit,
      orderBy: {
        created_at: 'desc',
      },
    });
    
    const total = await prisma.course.count({ where });
    
    res.json({
      courses,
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

// Get featured courses
router.get('/featured', async (req, res, next) => {
  try {
    const limit = parseInt(req.query.limit as string) || 3;
    
    const courses = await prisma.course.findMany({
      where: {
        visibility: 'PUBLIC',
      },
      select: {
        id: true,
        title: true,
        description: true,
        price_cents: true,
        currency: true,
        created_at: true,
        // In a real app, you would include the instructor
        // For now, we'll create a placeholder
      },
      take: limit,
      orderBy: {
        created_at: 'desc',
      },
    });
    
    // Add placeholder instructor data
    const coursesWithInstructor = courses.map(course => ({
      ...course,
      instructor: {
        name: 'John Doe', // Placeholder
      },
    }));
    
    res.json(coursesWithInstructor);
  } catch (error) {
    next(error);
  }
});

// Get course by ID
router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    
    const course = await prisma.course.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            lessons: true,
            enrollments: true,
          },
        },
      },
    });
    
    if (!course) {
      return next(new AppError('Course not found', 404));
    }
    
    // Check if course is public or user is authenticated
    if (course.visibility !== 'PUBLIC') {
      // If not authenticated, return 404
      if (!req.user) {
        return next(new AppError('Course not found', 404));
      }
      
      // If not admin or teacher who created the course, return 404
      if (req.user.role !== 'ADMIN' && course.created_by !== req.user.id) {
        return next(new AppError('Course not found', 404));
      }
    }
    
    res.json(course);
  } catch (error) {
    next(error);
  }
});

// Create course (teacher/admin only)
router.post(
  '/',
  authenticate,
  authorize('TEACHER', 'ADMIN'),
  [
    body('title').notEmpty().withMessage('Title is required'),
    body('description').notEmpty().withMessage('Description is required'),
    body('price_cents').isInt({ min: 0 }).withMessage('Price must be a positive integer'),
    body('currency').isIn(['USD', 'KES']).withMessage('Currency must be USD or KES'),
    body('visibility').optional().isIn(['DRAFT', 'PRIVATE', 'PUBLIC']).withMessage('Invalid visibility'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { title, description, price_cents, currency, visibility = 'DRAFT' } = req.body;
      
      // Create course
      const course = await prisma.course.create({
        data: {
          title,
          description,
          price_cents,
          currency,
          visibility,
          created_by: req.user.id,
        },
      });
      
      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'CREATE',
          target: 'COURSE',
          meta_json: { courseId: course.id },
        },
      });
      
      res.status(201).json({
        message: 'Course created successfully',
        course,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Update course (owner/admin only)
router.patch(
  '/:id',
  authenticate,
  [
    body('title').optional().notEmpty().withMessage('Title cannot be empty'),
    body('description').optional().notEmpty().withMessage('Description cannot be empty'),
    body('price_cents').optional().isInt({ min: 0 }).withMessage('Price must be a positive integer'),
    body('currency').optional().isIn(['USD', 'KES']).withMessage('Currency must be USD or KES'),
    body('visibility').optional().isIn(['DRAFT', 'PRIVATE', 'PUBLIC']).withMessage('Invalid visibility'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { id } = req.params;
      
      // Check if course exists
      const course = await prisma.course.findUnique({
        where: { id },
      });
      
      if (!course) {
        return next(new AppError('Course not found', 404));
      }
      
      // Check if user is authorized to update the course
      if (req.user.role !== 'ADMIN' && course.created_by !== req.user.id) {
        return next(new AppError('Not authorized to update this course', 403));
      }
      
      // Update course
      const { title, description, price_cents, currency, visibility } = req.body;
      
      const updatedCourse = await prisma.course.update({
        where: { id },
        data: {
          ...(title && { title }),
          ...(description && { description }),
          ...(price_cents !== undefined && { price_cents }),
          ...(currency && { currency }),
          ...(visibility && { visibility }),
        },
      });
      
      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'UPDATE',
          target: 'COURSE',
          meta_json: { courseId: id },
        },
      });
      
      res.json({
        message: 'Course updated successfully',
        course: updatedCourse,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Get course lessons
router.get('/:id/lessons', async (req, res, next) => {
  try {
    const { id } = req.params;
    
    // Check if course exists
    const course = await prisma.course.findUnique({
      where: { id },
    });
    
    if (!course) {
      return next(new AppError('Course not found', 404));
    }
    
    // Check if course is public or user is authenticated
    if (course.visibility !== 'PUBLIC') {
      // If not authenticated, return 404
      if (!req.user) {
        return next(new AppError('Course not found', 404));
      }
      
      // If not admin or teacher who created the course, check enrollment
      if (req.user.role !== 'ADMIN' && course.created_by !== req.user.id) {
        // Check if user is enrolled in the course
        const enrollment = await prisma.enrollment.findUnique({
          where: {
            user_id_course_id: {
              user_id: req.user.id,
              course_id: id,
            },
          },
        });
        
        if (!enrollment) {
          return next(new AppError('Not enrolled in this course', 403));
        }
      }
    }
    
    // Get lessons
    const lessons = await prisma.lesson.findMany({
      where: { course_id: id },
      orderBy: { order_index: 'asc' },
    });
    
    res.json(lessons);
  } catch (error) {
    next(error);
  }
});

// Create lesson (teacher/admin only)
router.post(
  '/:id/lessons',
  authenticate,
  authorize('TEACHER', 'ADMIN'),
  [
    body('title').notEmpty().withMessage('Title is required'),
    body('content_url').notEmpty().withMessage('Content URL is required'),
    body('content_type').notEmpty().withMessage('Content type is required'),
    body('duration_sec').optional().isInt({ min: 0 }).withMessage('Duration must be a positive integer'),
    body('order_index').optional().isInt({ min: 0 }).withMessage('Order index must be a positive integer'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { id } = req.params;
      
      // Check if course exists
      const course = await prisma.course.findUnique({
        where: { id },
      });
      
      if (!course) {
        return next(new AppError('Course not found', 404));
      }
      
      // Check if user is authorized to add lessons to the course
      if (req.user.role !== 'ADMIN' && course.created_by !== req.user.id) {
        return next(new AppError('Not authorized to add lessons to this course', 403));
      }
      
      // Get the highest order_index
      const highestOrderLesson = await prisma.lesson.findFirst({
        where: { course_id: id },
        orderBy: { order_index: 'desc' },
      });
      
      const nextOrderIndex = highestOrderLesson ? highestOrderLesson.order_index + 1 : 0;
      
      // Create lesson
      const { title, content_url, content_type, duration_sec } = req.body;
      const order_index = req.body.order_index !== undefined ? req.body.order_index : nextOrderIndex;
      
      const lesson = await prisma.lesson.create({
        data: {
          course_id: id,
          title,
          content_url,
          content_type,
          duration_sec,
          order_index,
        },
      });
      
      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'CREATE',
          target: 'LESSON',
          meta_json: { courseId: id, lessonId: lesson.id },
        },
      });
      
      res.status(201).json({
        message: 'Lesson created successfully',
        lesson,
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;