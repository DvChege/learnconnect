import express from 'express';
import { body, validationResult } from 'express-validator';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { config } from '../config';
import { AppError } from '../middleware/errorHandler';
import { authenticate } from '../middleware/auth';

const router = express.Router();
const prisma = new PrismaClient();

// Generate JWT tokens
const generateTokens = (userId: string) => {
  const accessToken = jwt.sign({ id: userId }, config.jwt.secret, {
    expiresIn: config.jwt.accessExpirySeconds,
  });
  
  const refreshToken = jwt.sign({ id: userId }, config.jwt.secret, {
    expiresIn: config.jwt.refreshExpirySeconds,
  });
  
  return { accessToken, refreshToken };
};

// Register a new user
router.post(
  '/register',
  [
    body('name').notEmpty().withMessage('Name is required'),
    body('email').isEmail().withMessage('Valid email is required'),
    body('password')
      .isLength({ min: 8 })
      .withMessage('Password must be at least 8 characters long'),
    body('phone').optional().isMobilePhone('any').withMessage('Valid phone number is required'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { name, email, password, phone } = req.body;
      
      // Check if user already exists
      const existingUser = await prisma.user.findFirst({
        where: {
          OR: [
            { email },
            ...(phone ? [{ phone }] : []),
          ],
        },
      });
      
      if (existingUser) {
        return next(new AppError('User already exists with this email or phone', 400));
      }
      
      // Hash password
      const salt = await bcrypt.genSalt(10);
      const password_hash = await bcrypt.hash(password, salt);
      
      // Create user
      const user = await prisma.user.create({
        data: {
          name,
          email,
          phone,
          password_hash,
          role: 'STUDENT', // Default role
        },
      });
      
      // Generate tokens
      const tokens = generateTokens(user.id);
      
      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: user.id,
          actor: user.email,
          action: 'REGISTER',
          target: 'USER',
          meta_json: { userId: user.id },
        },
      });
      
      res.status(201).json({
        message: 'User registered successfully',
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
        ...tokens,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Login user
router.post(
  '/login',
  [
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').notEmpty().withMessage('Password is required'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { email, password } = req.body;
      
      // Find user
      const user = await prisma.user.findUnique({
        where: { email },
      });
      
      if (!user) {
        return next(new AppError('Invalid credentials', 401));
      }
      
      // Check password
      const isMatch = await bcrypt.compare(password, user.password_hash);
      if (!isMatch) {
        return next(new AppError('Invalid credentials', 401));
      }
      
      // Generate tokens
      const tokens = generateTokens(user.id);
      
      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: user.id,
          actor: user.email,
          action: 'LOGIN',
          target: 'USER',
          meta_json: { userId: user.id },
        },
      });
      
      res.json({
        message: 'Login successful',
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
        ...tokens,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Refresh token
router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    
    if (!refreshToken) {
      return next(new AppError('Refresh token is required', 400));
    }
    
    // Verify refresh token
    const decoded = jwt.verify(refreshToken, config.jwt.secret) as { id: string };
    
    // Generate new tokens
    const tokens = generateTokens(decoded.id);
    
    res.json({
      message: 'Token refreshed successfully',
      ...tokens,
    });
  } catch (error) {
    next(new AppError('Invalid refresh token', 401));
  }
});

// Logout
router.post('/logout', authenticate, async (req, res, next) => {
  try {
    // Create audit log
    await prisma.auditLog.create({
      data: {
        user_id: req.user.id,
        actor: req.user.email,
        action: 'LOGOUT',
        target: 'USER',
        meta_json: { userId: req.user.id },
      },
    });
    
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    next(error);
  }
});

// Forgot password
router.post(
  '/password/forgot',
  [body('email').isEmail().withMessage('Valid email is required')],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { email } = req.body;
      
      // Find user
      const user = await prisma.user.findUnique({
        where: { email },
      });
      
      if (!user) {
        // Don't reveal that the user doesn't exist
        return res.json({ message: 'If your email is registered, you will receive a password reset link' });
      }
      
      // In a real application, you would generate a reset token and send an email
      // For this example, we'll just return a success message
      
      res.json({ message: 'If your email is registered, you will receive a password reset link' });
    } catch (error) {
      next(error);
    }
  }
);

// Reset password
router.post(
  '/password/reset',
  [
    body('token').notEmpty().withMessage('Token is required'),
    body('password')
      .isLength({ min: 8 })
      .withMessage('Password must be at least 8 characters long'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      
      const { token, password } = req.body;
      
      // In a real application, you would verify the reset token and update the password
      // For this example, we'll just return a success message
      
      res.json({ message: 'Password reset successfully' });
    } catch (error) {
      next(error);
    }
  }
);

export default router;