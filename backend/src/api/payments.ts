import express from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { authenticate } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';
import { config } from '../config';

// Import payment providers
let stripe: any;
if (config.payments.stripe.enabled) {
  stripe = require('stripe')(config.payments.stripe.secretKey);
}

const router = express.Router();
const prisma = new PrismaClient();

// Get user's payments
router.get('/me', authenticate, async (req, res, next) => {
  try {
    const payments = await prisma.payment.findMany({
      where: {
        user_id: req.user.id,
      },
      include: {
        transaction: true,
        course: {
          select: {
            id: true,
            title: true,
          },
        },
        subscription: true,
      },
      orderBy: {
        created_at: 'desc',
      },
    });

    res.json(payments);
  } catch (error) {
    logger.error('Error fetching payments:', error);
    next(error);
  }
});

// Create checkout session
router.post(
  '/checkout',
  authenticate,
  [
    body('method').isIn(['mpesa', 'stripe']).withMessage('Payment method must be mpesa or stripe'),
    body('course_id').optional().isString().withMessage('Course ID must be a string'),
    body('subscription_plan').optional().isString().withMessage('Subscription plan must be a string'),
    body('phone').optional().isMobilePhone('any').withMessage('Valid phone number is required for M-Pesa'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { method, course_id, subscription_plan, phone } = req.body;

      // Validate that either course_id or subscription_plan is provided, but not both
      if ((!course_id && !subscription_plan) || (course_id && subscription_plan)) {
        return next(new AppError('Either course_id or subscription_plan must be provided, but not both', 400));
      }

      // For M-Pesa, phone is required
      if (method === 'mpesa' && !phone) {
        return next(new AppError('Phone number is required for M-Pesa payments', 400));
      }

      let amount: number;
      let currency: string;
      let description: string;

      // Get payment details based on whether it's a course or subscription
      if (course_id) {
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

        if (existingEnrollment && existingEnrollment.status === 'ACTIVE') {
          return next(new AppError('Already enrolled in this course', 400));
        }

        amount = course.price_cents;
        currency = course.currency;
        description = `Payment for course: ${course.title}`;
      } else {
        // Handle subscription plan
        // In a real app, you would fetch subscription plan details from a database
        // For now, we'll use hardcoded values
        const subscriptionPlans = {
          monthly: {
            price_cents: 999, // $9.99
            currency: 'USD',
            name: 'Monthly Subscription',
          },
          annual: {
            price_cents: 9900, // $99.00
            currency: 'USD',
            name: 'Annual Subscription',
          },
          monthly_kes: {
            price_cents: 99900, // KES 999.00
            currency: 'KES',
            name: 'Monthly Subscription (KES)',
          },
          annual_kes: {
            price_cents: 999900, // KES 9,999.00
            currency: 'KES',
            name: 'Annual Subscription (KES)',
          },
        };

        const plan = subscriptionPlans[subscription_plan];
        if (!plan) {
          return next(new AppError('Invalid subscription plan', 400));
        }

        amount = plan.price_cents;
        currency = plan.currency;
        description = `Payment for subscription: ${plan.name}`;
      }

      // Create a pending transaction
      const transaction = await prisma.transaction.create({
        data: {
          user_id: req.user.id,
          amount_cents: amount,
          currency,
          provider: method,
          type: course_id ? 'COURSE_PURCHASE' : 'SUBSCRIPTION',
          status: 'PENDING',
          meta: JSON.stringify({
            course_id,
            subscription_plan,
            description,
          }),
        },
      });

      // Process payment based on method
      if (method === 'mpesa') {
        // Handle M-Pesa payment
        if (!config.payments.mpesa.enabled) {
          return next(new AppError('M-Pesa payments are not enabled', 400));
        }

        try {
          // In a real app, you would integrate with M-Pesa Daraja API here
          // For now, we'll simulate a successful STK push request

          // Update transaction with provider reference
          await prisma.transaction.update({
            where: { id: transaction.id },
            data: {
              provider_ref: `MPESA-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            },
          });

          // Create webhook record to track the callback
          await prisma.webhook.create({
            data: {
              provider: 'MPESA',
              event_id: transaction.id,
              event_type: 'STK_PUSH',
              payload_json: JSON.stringify({
                transaction_id: transaction.id,
                phone,
                amount: amount / 100, // Convert cents to base currency
              }),
              processed: false,
            },
          });

          // Return response with checkout details
          res.json({
            message: 'M-Pesa STK push initiated. Please check your phone to complete payment.',
            transaction_id: transaction.id,
            checkout_status: 'PENDING',
            phone,
          });
        } catch (error) {
          logger.error('Error processing M-Pesa payment:', error);
          
          // Update transaction status to failed
          await prisma.transaction.update({
            where: { id: transaction.id },
            data: {
              status: 'FAILED',
              meta: JSON.stringify({
                ...JSON.parse(transaction.meta),
                error: error.message,
              }),
            },
          });

          return next(new AppError('Failed to process M-Pesa payment', 500));
        }
      } else if (method === 'stripe') {
        // Handle Stripe payment
        if (!config.payments.stripe.enabled) {
          return next(new AppError('Stripe payments are not enabled', 400));
        }

        try {
          // Create Stripe checkout session
          const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            line_items: [
              {
                price_data: {
                  currency: currency.toLowerCase(),
                  product_data: {
                    name: description,
                  },
                  unit_amount: amount,
                },
                quantity: 1,
              },
            ],
            mode: course_id ? 'payment' : 'subscription',
            success_url: `${config.server.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${config.server.clientUrl}/payment/cancel`,
            client_reference_id: transaction.id,
            customer_email: req.user.email,
            metadata: {
              transaction_id: transaction.id,
              user_id: req.user.id,
              course_id: course_id || '',
              subscription_plan: subscription_plan || '',
            },
          });

          // Update transaction with provider reference
          await prisma.transaction.update({
            where: { id: transaction.id },
            data: {
              provider_ref: session.id,
            },
          });

          // Return response with checkout details
          res.json({
            message: 'Stripe checkout session created',
            transaction_id: transaction.id,
            checkout_status: 'PENDING',
            checkout_url: session.url,
            session_id: session.id,
          });
        } catch (error) {
          logger.error('Error processing Stripe payment:', error);
          
          // Update transaction status to failed
          await prisma.transaction.update({
            where: { id: transaction.id },
            data: {
              status: 'FAILED',
              meta: JSON.stringify({
                ...JSON.parse(transaction.meta),
                error: error.message,
              }),
            },
          });

          return next(new AppError('Failed to process Stripe payment', 500));
        }
      }
    } catch (error) {
      logger.error('Error creating checkout session:', error);
      next(error);
    }
  }
);

// M-Pesa callback webhook
router.post('/mpesa/callback', async (req, res, next) => {
  try {
    // In a real app, you would validate the callback signature
    // For now, we'll assume the callback is valid

    const { Body } = req.body;
    
    if (!Body || !Body.stkCallback) {
      return res.status(400).json({ ResultCode: 1, ResultDesc: 'Invalid callback data' });
    }

    const { ResultCode, ResultDesc, CheckoutRequestID, CallbackMetadata } = Body.stkCallback;

    // Find the webhook record
    const webhook = await prisma.webhook.findFirst({
      where: {
        provider: 'MPESA',
        event_type: 'STK_PUSH',
        processed: false,
        payload_json: {
          contains: CheckoutRequestID,
        },
      },
    });

    if (!webhook) {
      return res.status(404).json({ ResultCode: 1, ResultDesc: 'Webhook not found' });
    }

    // Update webhook record
    await prisma.webhook.update({
      where: { id: webhook.id },
      data: {
        processed: true,
        payload_json: JSON.stringify({
          ...JSON.parse(webhook.payload_json),
          callback: req.body,
        }),
      },
    });

    // Parse transaction ID from webhook payload
    const webhookData = JSON.parse(webhook.payload_json);
    const transactionId = webhookData.transaction_id;

    if (!transactionId) {
      return res.status(400).json({ ResultCode: 1, ResultDesc: 'Transaction ID not found' });
    }

    // Find the transaction
    const transaction = await prisma.transaction.findUnique({
      where: { id: transactionId },
    });

    if (!transaction) {
      return res.status(404).json({ ResultCode: 1, ResultDesc: 'Transaction not found' });
    }

    // Process the callback result
    if (ResultCode === 0) {
      // Payment successful
      // Extract payment details from CallbackMetadata
      const metadataItems = CallbackMetadata?.Item || [];
      const mpesaReceiptNumber = metadataItems.find(item => item.Name === 'MpesaReceiptNumber')?.Value;

      // Update transaction status
      await prisma.transaction.update({
        where: { id: transactionId },
        data: {
          status: 'SUCCESS',
          provider_ref: mpesaReceiptNumber || transaction.provider_ref,
          meta: JSON.stringify({
            ...JSON.parse(transaction.meta),
            mpesa_receipt: mpesaReceiptNumber,
            callback_data: CallbackMetadata,
          }),
        },
      });

      // Process the payment based on transaction type
      const meta = JSON.parse(transaction.meta);
      
      if (transaction.type === 'COURSE_PURCHASE' && meta.course_id) {
        // Create payment record
        const payment = await prisma.payment.create({
          data: {
            user_id: transaction.user_id,
            course_id: meta.course_id,
            transaction_id: transaction.id,
            payment_method: 'MPESA',
            status: 'COMPLETED',
          },
        });

        // Create enrollment
        await prisma.enrollment.create({
          data: {
            user_id: transaction.user_id,
            course_id: meta.course_id,
            status: 'ACTIVE',
            access_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year
          },
        });

        // Create audit log
        await prisma.auditLog.create({
          data: {
            user_id: transaction.user_id,
            action: 'PAYMENT',
            target: 'COURSE',
            meta_json: { courseId: meta.course_id, transactionId, paymentId: payment.id },
          },
        });
      } else if (transaction.type === 'SUBSCRIPTION' && meta.subscription_plan) {
        // Calculate subscription end date based on plan
        const isAnnual = meta.subscription_plan.includes('annual');
        const currentPeriodEnd = new Date();
        currentPeriodEnd.setMonth(currentPeriodEnd.getMonth() + (isAnnual ? 12 : 1));

        // Create or update subscription
        const existingSubscription = await prisma.subscription.findFirst({
          where: {
            user_id: transaction.user_id,
            status: 'ACTIVE',
          },
        });

        let subscription;

        if (existingSubscription) {
          // Update existing subscription
          subscription = await prisma.subscription.update({
            where: { id: existingSubscription.id },
            data: {
              plan: meta.subscription_plan,
              current_period_end: currentPeriodEnd,
            },
          });
        } else {
          // Create new subscription
          subscription = await prisma.subscription.create({
            data: {
              user_id: transaction.user_id,
              plan: meta.subscription_plan,
              status: 'ACTIVE',
              current_period_end: currentPeriodEnd,
              provider: 'MPESA',
              provider_customer_id: transaction.provider_ref,
            },
          });
        }

        // Create payment record
        const payment = await prisma.payment.create({
          data: {
            user_id: transaction.user_id,
            subscription_id: subscription.id,
            transaction_id: transaction.id,
            payment_method: 'MPESA',
            status: 'COMPLETED',
          },
        });

        // Create audit log
        await prisma.auditLog.create({
          data: {
            user_id: transaction.user_id,
            action: 'PAYMENT',
            target: 'SUBSCRIPTION',
            meta_json: { subscriptionId: subscription.id, transactionId, paymentId: payment.id },
          },
        });
      }
    } else {
      // Payment failed
      await prisma.transaction.update({
        where: { id: transactionId },
        data: {
          status: 'FAILED',
          meta: JSON.stringify({
            ...JSON.parse(transaction.meta),
            error: ResultDesc,
            callback_data: req.body,
          }),
        },
      });

      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: transaction.user_id,
          action: 'PAYMENT_FAILED',
          target: transaction.type === 'COURSE_PURCHASE' ? 'COURSE' : 'SUBSCRIPTION',
          meta_json: { transactionId, error: ResultDesc },
        },
      });
    }

    // Respond to M-Pesa
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (error) {
    logger.error('Error processing M-Pesa callback:', error);
    
    // Always respond with success to M-Pesa to prevent retries
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    
    // Log the error for internal tracking
    await prisma.auditLog.create({
      data: {
        action: 'ERROR',
        target: 'MPESA_CALLBACK',
        meta_json: { error: error.message, payload: req.body },
      },
    });
  }
});

// Stripe webhook
router.post('/stripe/webhook', async (req, res, next) => {
  try {
    if (!config.payments.stripe.enabled) {
      return res.status(400).json({ error: 'Stripe payments are not enabled' });
    }

    const signature = req.headers['stripe-signature'];
    
    if (!signature) {
      return res.status(400).json({ error: 'Missing stripe-signature header' });
    }

    // Verify webhook signature
    let event;
    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        signature,
        config.payments.stripe.webhookSecret
      );
    } catch (err) {
      logger.error('Stripe webhook signature verification failed:', err);
      return res.status(400).json({ error: 'Webhook signature verification failed' });
    }

    // Create webhook record
    await prisma.webhook.create({
      data: {
        provider: 'STRIPE',
        event_id: event.id,
        event_type: event.type,
        payload_json: JSON.stringify(event),
        processed: false,
      },
    });

    // Handle the event
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        
        // Find the transaction using the client_reference_id
        const transaction = await prisma.transaction.findFirst({
          where: {
            provider_ref: session.id,
          },
        });

        if (!transaction) {
          logger.error('Transaction not found for Stripe session:', session.id);
          return res.status(404).json({ error: 'Transaction not found' });
        }

        // Update transaction status
        await prisma.transaction.update({
          where: { id: transaction.id },
          data: {
            status: 'SUCCESS',
            meta: JSON.stringify({
              ...JSON.parse(transaction.meta),
              stripe_session: session,
            }),
          },
        });

        // Process the payment based on transaction type
        const meta = JSON.parse(transaction.meta);
        
        if (transaction.type === 'COURSE_PURCHASE' && meta.course_id) {
          // Create payment record
          const payment = await prisma.payment.create({
            data: {
              user_id: transaction.user_id,
              course_id: meta.course_id,
              transaction_id: transaction.id,
              payment_method: 'STRIPE',
              status: 'COMPLETED',
            },
          });

          // Create enrollment
          await prisma.enrollment.create({
            data: {
              user_id: transaction.user_id,
              course_id: meta.course_id,
              status: 'ACTIVE',
              access_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year
            },
          });

          // Create audit log
          await prisma.auditLog.create({
            data: {
              user_id: transaction.user_id,
              action: 'PAYMENT',
              target: 'COURSE',
              meta_json: { courseId: meta.course_id, transactionId: transaction.id, paymentId: payment.id },
            },
          });
        } else if (transaction.type === 'SUBSCRIPTION' && meta.subscription_plan) {
          // For Stripe subscriptions, we'll use Stripe's subscription object
          const stripeSubscriptionId = session.subscription;
          
          if (!stripeSubscriptionId) {
            logger.error('Stripe subscription ID not found in session:', session.id);
            return res.status(400).json({ error: 'Subscription ID not found' });
          }
          
          // Get subscription details from Stripe
          const stripeSubscription = await stripe.subscriptions.retrieve(stripeSubscriptionId);
          
          // Calculate current period end
          const currentPeriodEnd = new Date(stripeSubscription.current_period_end * 1000);
          
          // Create or update subscription
          const existingSubscription = await prisma.subscription.findFirst({
            where: {
              user_id: transaction.user_id,
              status: 'ACTIVE',
            },
          });

          let subscription;

          if (existingSubscription) {
            // Update existing subscription
            subscription = await prisma.subscription.update({
              where: { id: existingSubscription.id },
              data: {
                plan: meta.subscription_plan,
                current_period_end: currentPeriodEnd,
                provider: 'STRIPE',
                provider_customer_id: session.customer,
              },
            });
          } else {
            // Create new subscription
            subscription = await prisma.subscription.create({
              data: {
                user_id: transaction.user_id,
                plan: meta.subscription_plan,
                status: 'ACTIVE',
                current_period_end: currentPeriodEnd,
                provider: 'STRIPE',
                provider_customer_id: session.customer,
              },
            });
          }

          // Create payment record
          const payment = await prisma.payment.create({
            data: {
              user_id: transaction.user_id,
              subscription_id: subscription.id,
              transaction_id: transaction.id,
              payment_method: 'STRIPE',
              status: 'COMPLETED',
            },
          });

          // Create audit log
          await prisma.auditLog.create({
            data: {
              user_id: transaction.user_id,
              action: 'PAYMENT',
              target: 'SUBSCRIPTION',
              meta_json: { subscriptionId: subscription.id, transactionId: transaction.id, paymentId: payment.id },
            },
          });
        }
        
        break;
      }
      
      case 'invoice.payment_succeeded': {
        // Handle subscription renewal payments
        const invoice = event.data.object;
        const stripeSubscriptionId = invoice.subscription;
        const stripeCustomerId = invoice.customer;
        
        if (!stripeSubscriptionId || !stripeCustomerId) {
          logger.error('Missing subscription or customer ID in invoice:', invoice.id);
          return res.status(400).json({ error: 'Missing subscription or customer ID' });
        }
        
        // Find the subscription in our database
        const subscription = await prisma.subscription.findFirst({
          where: {
            provider: 'STRIPE',
            provider_customer_id: stripeCustomerId,
            status: 'ACTIVE',
          },
        });
        
        if (!subscription) {
          logger.error('Subscription not found for customer:', stripeCustomerId);
          return res.status(404).json({ error: 'Subscription not found' });
        }
        
        // Get subscription details from Stripe
        const stripeSubscription = await stripe.subscriptions.retrieve(stripeSubscriptionId);
        
        // Update subscription period
        await prisma.subscription.update({
          where: { id: subscription.id },
          data: {
            current_period_end: new Date(stripeSubscription.current_period_end * 1000),
          },
        });
        
        // Create transaction record
        const transaction = await prisma.transaction.create({
          data: {
            user_id: subscription.user_id,
            amount_cents: invoice.amount_paid,
            currency: invoice.currency.toUpperCase(),
            provider: 'STRIPE',
            provider_ref: invoice.id,
            type: 'SUBSCRIPTION',
            status: 'SUCCESS',
            meta: JSON.stringify({
              subscription_plan: subscription.plan,
              invoice_id: invoice.id,
              subscription_id: stripeSubscriptionId,
            }),
          },
        });
        
        // Create payment record
        const payment = await prisma.payment.create({
          data: {
            user_id: subscription.user_id,
            subscription_id: subscription.id,
            transaction_id: transaction.id,
            payment_method: 'STRIPE',
            status: 'COMPLETED',
          },
        });
        
        // Create audit log
        await prisma.auditLog.create({
          data: {
            user_id: subscription.user_id,
            action: 'PAYMENT',
            target: 'SUBSCRIPTION_RENEWAL',
            meta_json: { subscriptionId: subscription.id, transactionId: transaction.id, paymentId: payment.id },
          },
        });
        
        break;
      }
      
      case 'customer.subscription.deleted': {
        // Handle subscription cancellation
        const stripeSubscription = event.data.object;
        const stripeCustomerId = stripeSubscription.customer;
        
        // Find the subscription in our database
        const subscription = await prisma.subscription.findFirst({
          where: {
            provider: 'STRIPE',
            provider_customer_id: stripeCustomerId,
            status: 'ACTIVE',
          },
        });
        
        if (!subscription) {
          logger.error('Subscription not found for customer:', stripeCustomerId);
          return res.status(404).json({ error: 'Subscription not found' });
        }
        
        // Update subscription status
        await prisma.subscription.update({
          where: { id: subscription.id },
          data: {
            status: 'CANCELLED',
          },
        });
        
        // Create audit log
        await prisma.auditLog.create({
          data: {
            user_id: subscription.user_id,
            action: 'CANCEL',
            target: 'SUBSCRIPTION',
            meta_json: { subscriptionId: subscription.id },
          },
        });
        
        break;
      }
    }

    // Update webhook record as processed
    await prisma.webhook.update({
      where: {
        provider_event_id: {
          provider: 'STRIPE',
          event_id: event.id,
        },
      },
      data: {
        processed: true,
      },
    });

    res.json({ received: true });
  } catch (error) {
    logger.error('Error processing Stripe webhook:', error);
    
    // Always respond with success to Stripe to prevent retries
    res.json({ received: true });
    
    // Log the error for internal tracking
    await prisma.auditLog.create({
      data: {
        action: 'ERROR',
        target: 'STRIPE_WEBHOOK',
        meta_json: { error: error.message },
      },
    });
  }
});

// Check payment status
router.get('/status/:transactionId', authenticate, async (req, res, next) => {
  try {
    const { transactionId } = req.params;

    // Find the transaction
    const transaction = await prisma.transaction.findUnique({
      where: { id: transactionId },
    });

    if (!transaction) {
      return next(new AppError('Transaction not found', 404));
    }

    // Check if the transaction belongs to the user
    if (transaction.user_id !== req.user.id && req.user.role !== 'ADMIN') {
      return next(new AppError('Not authorized to view this transaction', 403));
    }

    // Find associated payment
    const payment = await prisma.payment.findFirst({
      where: {
        transaction_id: transactionId,
      },
    });

    // Find enrollment if it's a course purchase
    let enrollment = null;
    const meta = JSON.parse(transaction.meta);
    
    if (transaction.type === 'COURSE_PURCHASE' && meta.course_id) {
      enrollment = await prisma.enrollment.findUnique({
        where: {
          user_id_course_id: {
            user_id: req.user.id,
            course_id: meta.course_id,
          },
        },
      });
    }

    res.json({
      transaction,
      payment,
      enrollment,
      meta: JSON.parse(transaction.meta),
    });
  } catch (error) {
    logger.error('Error checking payment status:', error);
    next(error);
  }
});

export default router;