import express from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { authenticate } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = express.Router();
const prisma = new PrismaClient();

// Get user's enrollments
router.get('/me', authenticate, async (req, res, next) => {
  try {
    const enrollments = await prisma.enrollment.findMany({
      where: {
        user_id: req.user.id,
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true,
            price_cents: true,
            currency: true,
            created_at: true,
            _count: {
              select: {
                lessons: true,
              },
            },
          },
        },
      },
      orderBy: {
        created_at: 'desc',
      },
    });

    // Calculate progress for each enrollment
    const enrollmentsWithProgress = await Promise.all(
      enrollments.map(async (enrollment) => {
        // Get total lessons count
        const totalLessons = enrollment.course._count.lessons;

        // Get completed lessons count
        const completedLessons = await prisma.progress.count({
          where: {
            user_id: req.user.id,
            lesson: {
              course_id: enrollment.course_id,
            },
            completed: true,
          },
        });

        // Calculate progress percentage
        const progressPercentage = totalLessons > 0 
          ? Math.round((completedLessons / totalLessons) * 100) 
          : 0;

        return {
          ...enrollment,
          progress: {
            completed: completedLessons,
            total: totalLessons,
            percentage: progressPercentage,
          },
        };
      })
    );

    res.json(enrollmentsWithProgress);
  } catch (error) {
    logger.error('Error fetching enrollments:', error);
    next(error);
  }
});

// Create enrollment
router.post(
  '/',
  authenticate,
  [
    body('course_id').notEmpty().withMessage('Course ID is required'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { course_id } = req.body;

      // Check if course exists
      const course = await prisma.course.findUnique({
        where: { id: course_id },
      });

      if (!course) {
        return next(new AppError('Course not found', 404));
      }

      // Check if user is already enrolled
      const existingEnrollment = await prisma.enrollment.findUnique({
        where: {
          user_id_course_id: {
            user_id: req.user.id,
            course_id,
          },
        },
      });

      if (existingEnrollment) {
        return next(new AppError('Already enrolled in this course', 400));
      }

      // Check if user has a valid payment for this course
      const validPayment = await prisma.payment.findFirst({
        where: {
          user_id: req.user.id,
          course_id,
          status: 'COMPLETED',
        },
      });

      // Check if user has an active subscription
      const activeSubscription = await prisma.subscription.findFirst({
        where: {
          user_id: req.user.id,
          status: 'ACTIVE',
          current_period_end: {
            gt: new Date(),
          },
        },
      });

      // If no valid payment or active subscription, return error
      if (!validPayment && !activeSubscription) {
        return next(new AppError('Payment required to enroll in this course', 402));
      }

      // Calculate access expiration date (1 year from now for individual course purchases)
      // For subscriptions, access is tied to subscription status
      const accessExpiresAt = validPayment 
        ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) // 1 year
        : null; // For subscription-based access, we'll check subscription status instead

      // Create enrollment
      const enrollment = await prisma.enrollment.create({
        data: {
          user_id: req.user.id,
          course_id,
          status: 'ACTIVE',
          access_expires_at: accessExpiresAt,
        },
      });

      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'ENROLL',
          target: 'COURSE',
          meta_json: { courseId: course_id, enrollmentId: enrollment.id },
        },
      });

      res.status(201).json({
        message: 'Successfully enrolled in course',
        enrollment,
      });
    } catch (error) {
      logger.error('Error creating enrollment:', error);
      next(error);
    }
  }
);

// Get enrollment details
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    const enrollment = await prisma.enrollment.findUnique({
      where: { id },
      include: {
        course: true,
      },
    });

    if (!enrollment) {
      return next(new AppError('Enrollment not found', 404));
    }

    // Check if the enrollment belongs to the user
    if (enrollment.user_id !== req.user.id && req.user.role !== 'ADMIN') {
      return next(new AppError('Not authorized to view this enrollment', 403));
    }

    res.json(enrollment);
  } catch (error) {
    logger.error('Error fetching enrollment details:', error);
    next(error);
  }
});

// Cancel enrollment
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    const enrollment = await prisma.enrollment.findUnique({
      where: { id },
    });

    if (!enrollment) {
      return next(new AppError('Enrollment not found', 404));
    }

    // Check if the enrollment belongs to the user
    if (enrollment.user_id !== req.user.id && req.user.role !== 'ADMIN') {
      return next(new AppError('Not authorized to cancel this enrollment', 403));
    }

    // Update enrollment status to CANCELLED
    const updatedEnrollment = await prisma.enrollment.update({
      where: { id },
      data: {
        status: 'CANCELLED',
      },
    });

    // Create audit log
    await prisma.auditLog.create({
      data: {
        user_id: req.user.id,
        actor: req.user.email,
        action: 'CANCEL',
        target: 'ENROLLMENT',
        meta_json: { enrollmentId: id, courseId: enrollment.course_id },
      },
    });

    res.json({
      message: 'Enrollment cancelled successfully',
      enrollment: updatedEnrollment,
    });
  } catch (error) {
    logger.error('Error cancelling enrollment:', error);
    next(error);
  }
});

export default router;