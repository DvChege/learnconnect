import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticate, authorize } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = express.Router();
const prisma = new PrismaClient();

// Get platform-wide analytics (admin only)
router.get('/platform', authenticate, authorize(['ADMIN']), async (req, res, next) => {
  try {
    // Get total users count
    const totalUsers = await prisma.user.count();
    
    // Get users by role
    const usersByRole = await prisma.user.groupBy({
      by: ['role'],
      _count: {
        id: true,
      },
    });

    // Get total courses count
    const totalCourses = await prisma.course.count();

    // Get total enrollments
    const totalEnrollments = await prisma.enrollment.count();

    // Get total revenue
    const payments = await prisma.payment.findMany({
      where: {
        status: 'COMPLETED',
      },
      select: {
        amount: true,
        currency: true,
      },
    });

    // Calculate revenue by currency
    const revenueByCurrency = payments.reduce((acc: Record<string, number>, payment) => {
      const currency = payment.currency;
      if (!acc[currency]) {
        acc[currency] = 0;
      }
      acc[currency] += payment.amount;
      return acc;
    }, {});

    // Get new users in the last 30 days
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    const newUsers = await prisma.user.count({
      where: {
        created_at: {
          gte: thirtyDaysAgo,
        },
      },
    });

    // Get new enrollments in the last 30 days
    const newEnrollments = await prisma.enrollment.count({
      where: {
        created_at: {
          gte: thirtyDaysAgo,
        },
      },
    });

    // Get active subscriptions
    const activeSubscriptions = await prisma.subscription.count({
      where: {
        status: 'ACTIVE',
      },
    });

    res.json({
      users: {
        total: totalUsers,
        byRole: usersByRole.reduce((acc: Record<string, number>, item) => {
          acc[item.role] = item._count.id;
          return acc;
        }, {}),
        newLast30Days: newUsers,
      },
      courses: {
        total: totalCourses,
      },
      enrollments: {
        total: totalEnrollments,
        newLast30Days: newEnrollments,
      },
      revenue: revenueByCurrency,
      subscriptions: {
        active: activeSubscriptions,
      },
    });
  } catch (error) {
    logger.error('Error fetching platform analytics:', error);
    next(error);
  }
});

// Get teacher analytics for their courses
router.get('/teacher', authenticate, authorize(['TEACHER', 'ADMIN']), async (req, res, next) => {
  try {
    // Get courses created by the teacher
    const courses = await prisma.course.findMany({
      where: {
        created_by: req.user.id,
      },
      select: {
        id: true,
        title: true,
        price: true,
        currency: true,
      },
    });

    const courseIds = courses.map(course => course.id);

    // Get enrollment counts for each course
    const enrollmentCounts = await prisma.enrollment.groupBy({
      by: ['course_id'],
      where: {
        course_id: {
          in: courseIds,
        },
      },
      _count: {
        id: true,
      },
    });

    // Get completion rates for each course
    const completionRates = await Promise.all(
      courseIds.map(async (courseId) => {
        const totalEnrollments = await prisma.enrollment.count({
          where: {
            course_id: courseId,
          },
        });

        const completedEnrollments = await prisma.certificate.count({
          where: {
            course_id: courseId,
          },
        });

        return {
          courseId,
          completionRate: totalEnrollments > 0 ? (completedEnrollments / totalEnrollments) * 100 : 0,
        };
      })
    );

    // Get revenue for each course
    const courseRevenue = await prisma.payment.groupBy({
      by: ['course_id', 'currency'],
      where: {
        course_id: {
          in: courseIds,
        },
        status: 'COMPLETED',
      },
      _sum: {
        amount: true,
      },
    });

    // Format the response
    const courseAnalytics = courses.map(course => {
      const enrollmentCount = enrollmentCounts.find(e => e.course_id === course.id)?._count.id || 0;
      const completionRate = completionRates.find(c => c.courseId === course.id)?.completionRate || 0;
      const revenue = courseRevenue
        .filter(r => r.course_id === course.id)
        .map(r => ({
          currency: r.currency,
          amount: r._sum.amount || 0,
        }));

      return {
        id: course.id,
        title: course.title,
        enrollments: enrollmentCount,
        completionRate: Math.round(completionRate * 100) / 100, // Round to 2 decimal places
        revenue,
      };
    });

    res.json(courseAnalytics);
  } catch (error) {
    logger.error('Error fetching teacher analytics:', error);
    next(error);
  }
});

// Get detailed analytics for a specific course
router.get('/courses/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Check if course exists
    const course = await prisma.course.findUnique({
      where: { id },
    });

    if (!course) {
      return next(new AppError('Course not found', 404));
    }

    // Check if user is authorized to view analytics
    if (course.created_by !== req.user.id && req.user.role !== 'ADMIN') {
      return next(new AppError('Not authorized to view course analytics', 403));
    }

    // Get enrollment count
    const enrollmentCount = await prisma.enrollment.count({
      where: {
        course_id: id,
      },
    });

    // Get enrollments by date (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const enrollmentsByDate = await prisma.enrollment.groupBy({
      by: ['created_at'],
      where: {
        course_id: id,
        created_at: {
          gte: thirtyDaysAgo,
        },
      },
      _count: {
        id: true,
      },
    });

    // Get completion rate
    const completedCount = await prisma.certificate.count({
      where: {
        course_id: id,
      },
    });

    const completionRate = enrollmentCount > 0 ? (completedCount / enrollmentCount) * 100 : 0;

    // Get average progress for all enrollments
    const progressRecords = await prisma.progress.findMany({
      where: {
        enrollment: {
          course_id: id,
        },
      },
      select: {
        watched_seconds: true,
        completed: true,
        lesson: {
          select: {
            duration: true,
          },
        },
      },
    });

    let totalProgress = 0;
    let totalLessons = 0;

    progressRecords.forEach(record => {
      if (record.lesson.duration) {
        const lessonProgress = record.completed ? 100 : (record.watched_seconds / record.lesson.duration) * 100;
        totalProgress += lessonProgress;
        totalLessons++;
      }
    });

    const averageProgress = totalLessons > 0 ? totalProgress / totalLessons : 0;

    // Get revenue
    const revenue = await prisma.payment.groupBy({
      by: ['currency'],
      where: {
        course_id: id,
        status: 'COMPLETED',
      },
      _sum: {
        amount: true,
      },
    });

    // Get quiz performance
    const quizAttempts = await prisma.attempt.findMany({
      where: {
        quiz: {
          course_id: id,
        },
      },
      select: {
        score: true,
        quiz: {
          select: {
            title: true,
          },
        },
      },
    });

    const quizPerformance = quizAttempts.reduce((acc: Record<string, { attempts: number, averageScore: number }>, attempt) => {
      const quizTitle = attempt.quiz.title;
      if (!acc[quizTitle]) {
        acc[quizTitle] = {
          attempts: 0,
          averageScore: 0,
        };
      }
      acc[quizTitle].attempts += 1;
      acc[quizTitle].averageScore += attempt.score;
      return acc;
    }, {});

    // Calculate average scores
    Object.keys(quizPerformance).forEach(quiz => {
      quizPerformance[quiz].averageScore = quizPerformance[quiz].averageScore / quizPerformance[quiz].attempts;
    });

    res.json({
      id: course.id,
      title: course.title,
      enrollments: {
        total: enrollmentCount,
        byDate: enrollmentsByDate.map(item => ({
          date: item.created_at,
          count: item._count.id,
        })),
      },
      completion: {
        rate: Math.round(completionRate * 100) / 100,
        completed: completedCount,
      },
      progress: {
        averageProgress: Math.round(averageProgress * 100) / 100,
      },
      revenue: revenue.map(item => ({
        currency: item.currency,
        amount: item._sum.amount || 0,
      })),
      quizPerformance: Object.keys(quizPerformance).map(quiz => ({
        quiz,
        attempts: quizPerformance[quiz].attempts,
        averageScore: Math.round(quizPerformance[quiz].averageScore * 100) / 100,
      })),
    });
  } catch (error) {
    logger.error('Error fetching course analytics:', error);
    next(error);
  }
});

// Get user engagement analytics (admin only)
router.get('/engagement', authenticate, authorize(['ADMIN']), async (req, res, next) => {
  try {
    // Get active users in the last 7 days
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const activeUsers = await prisma.auditLog.groupBy({
      by: ['user_id'],
      where: {
        created_at: {
          gte: sevenDaysAgo,
        },
      },
      _count: {
        id: true,
      },
    });

    // Get most active courses (by enrollment and progress)
    const activeCourses = await prisma.enrollment.groupBy({
      by: ['course_id'],
      _count: {
        id: true,
      },
      orderBy: {
        _count: {
          id: 'desc',
        },
      },
      take: 10,
    });

    // Get course details for the most active courses
    const courseDetails = await prisma.course.findMany({
      where: {
        id: {
          in: activeCourses.map(c => c.course_id),
        },
      },
      select: {
        id: true,
        title: true,
      },
    });

    // Get most active chat sessions
    const activeChatSessions = await prisma.chatMessage.groupBy({
      by: ['session_id'],
      _count: {
        id: true,
      },
      orderBy: {
        _count: {
          id: 'desc',
        },
      },
      take: 10,
    });

    // Get session details
    const sessionDetails = await prisma.chatSession.findMany({
      where: {
        id: {
          in: activeChatSessions.map(s => s.session_id),
        },
      },
      select: {
        id: true,
        title: true,
        course_id: true,
      },
    });

    res.json({
      activeUsers: activeUsers.length,
      activeCourses: activeCourses.map(course => {
        const details = courseDetails.find(c => c.id === course.course_id);
        return {
          id: course.course_id,
          title: details?.title || 'Unknown Course',
          enrollments: course._count.id,
        };
      }),
      activeChatSessions: activeChatSessions.map(session => {
        const details = sessionDetails.find(s => s.id === session.session_id);
        return {
          id: session.session_id,
          title: details?.title || 'Unknown Session',
          courseId: details?.course_id || null,
          messageCount: session._count.id,
        };
      }),
    });
  } catch (error) {
    logger.error('Error fetching engagement analytics:', error);
    next(error);
  }
});

export default router;