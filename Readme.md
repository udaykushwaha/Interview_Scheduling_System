Interview Scheduling System - Design Documentation
Table of Contents

System Overview
Database Schema
API Design
Architecture & Design Patterns
Error Handling
Race Condition Handling
Flow Diagrams


System Overview
The Interview Scheduling System enables interviewers to set weekly availability and candidates to book interview slots. The system handles concurrent bookings, enforces capacity limits, and provides rescheduling capabilities.
Key Features

Interviewer Management: Define weekly availability patterns and capacity limits
Slot Generation: Automatically generates bookable slots for 2 weeks ahead
Concurrent Booking Support: Handles multiple candidates booking simultaneously
Capacity Management: Enforces maximum interviews per week per interviewer
Rescheduling: Allows candidates to change their booked slots


Database Schema
Tables
1. interviewers
Stores interviewer information and basic profile data.
sqlCREATE TABLE interviewers (
    id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    department VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_email (email)
);
2. interviewer_availability
Defines weekly availability patterns for each interviewer.
sqlCREATE TABLE interviewer_availability (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    interviewer_id VARCHAR(50) NOT NULL,
    day_of_week ENUM('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday') NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    max_interviews_per_week INT NOT NULL DEFAULT 10,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (interviewer_id) REFERENCES interviewers(id) ON DELETE CASCADE,
    INDEX idx_interviewer_active (interviewer_id, is_active),
    INDEX idx_day (day_of_week)
);
3. interview_slots
Generated time slots available for booking.
sqlCREATE TABLE interview_slots (
    id VARCHAR(100) PRIMARY KEY,
    interviewer_id VARCHAR(50) NOT NULL,
    slot_datetime DATETIME NOT NULL,
    duration_minutes INT DEFAULT 60,
    status ENUM('available', 'booked', 'cancelled') DEFAULT 'available',
    version INT DEFAULT 1,  -- For optimistic locking
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (interviewer_id) REFERENCES interviewers(id) ON DELETE CASCADE,
    INDEX idx_slot_datetime (slot_datetime),
    INDEX idx_interviewer_datetime (interviewer_id, slot_datetime),
    INDEX idx_status_datetime (status, slot_datetime),
    UNIQUE KEY unique_interviewer_slot (interviewer_id, slot_datetime)
);
4. bookings
Stores confirmed interview bookings.
sqlCREATE TABLE bookings (
    id VARCHAR(100) PRIMARY KEY,
    slot_id VARCHAR(100) NOT NULL,
    candidate_name VARCHAR(255) NOT NULL,
    candidate_email VARCHAR(255) NOT NULL,
    candidate_phone VARCHAR(20),
    status ENUM('confirmed', 'cancelled', 'completed', 'no_show') DEFAULT 'confirmed',
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    cancelled_at TIMESTAMP NULL,
    FOREIGN KEY (slot_id) REFERENCES interview_slots(id) ON DELETE RESTRICT,
    INDEX idx_candidate_email (candidate_email),
    INDEX idx_status (status),
    INDEX idx_created_at (created_at)
);
5. booking_history
Audit trail for all booking changes.
sqlCREATE TABLE booking_history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    booking_id VARCHAR(100) NOT NULL,
    action ENUM('created', 'rescheduled', 'cancelled') NOT NULL,
    old_slot_id VARCHAR(100),
    new_slot_id VARCHAR(100),
    changed_by VARCHAR(255),
    reason TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
    INDEX idx_booking_id (booking_id),
    INDEX idx_created_at (created_at)
);
6. slot_locks
Temporary locks for preventing race conditions during booking.
sqlCREATE TABLE slot_locks (
    slot_id VARCHAR(100) PRIMARY KEY,
    locked_by VARCHAR(255) NOT NULL,
    locked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL,
    FOREIGN KEY (slot_id) REFERENCES interview_slots(id) ON DELETE CASCADE,
    INDEX idx_expires_at (expires_at)
);
Relationships

One interviewer can have multiple availability patterns (1:N)
One availability pattern generates multiple slots (1:N)
One slot can have one booking (1:1)
One booking can have multiple history entries (1:N)


API Design
Base URL
https://api.interviewscheduler.com/api/v1
Authentication
All API requests require JWT token in Authorization header:
Authorization: Bearer <jwt_token>

Interviewer APIs
1. Create Availability
Endpoint: POST /interviewer/availability
Description: Define weekly availability pattern for an interviewer.
Request Body:
json{
  "interviewerId": "INT001",
  "daysOfWeek": ["Monday", "Tuesday", "Wednesday"],
  "timeSlots": ["09:00", "10:00", "14:00", "15:00"],
  "maxInterviewsPerWeek": 10,
  "durationMinutes": 60
}
Response (201 Created):
json{
  "success": true,
  "data": {
    "availabilityId": "AV12345",
    "interviewerId": "INT001",
    "slotsGenerated": 24,
    "validFrom": "2025-12-17T00:00:00Z",
    "validUntil": "2025-12-31T23:59:59Z"
  }
}
Error Responses:

400 Bad Request: Invalid input data
409 Conflict: Overlapping availability exists
500 Internal Server Error: Server error


2. Get Availability
Endpoint: GET /interviewer/availability/{interviewerId}
Description: Retrieve availability configuration for an interviewer.
Response (200 OK):
json{
  "success": true,
  "data": {
    "interviewerId": "INT001",
    "availability": [
      {
        "id": "AV12345",
        "dayOfWeek": "Monday",
        "startTime": "09:00",
        "endTime": "17:00",
        "maxInterviewsPerWeek": 10
      }
    ]
  }
}

3. Update Availability
Endpoint: PUT /interviewer/availability/{availabilityId}
Description: Modify existing availability pattern.
Request Body:
json{
  "maxInterviewsPerWeek": 15,
  "isActive": true
}
Response (200 OK):
json{
  "success": true,
  "data": {
    "availabilityId": "AV12345",
    "updated": true
  }
}

Slot APIs
4. Get Available Slots
Endpoint: GET /slots/available
Description: Retrieve all bookable slots with optional filters.
Query Parameters:

interviewerId (optional): Filter by interviewer
startDate (optional): Start date range
endDate (optional): End date range
page (optional): Page number (default: 1)
limit (optional): Results per page (default: 50)

Request Example:
GET /slots/available?interviewerId=INT001&startDate=2025-12-17&limit=20
Response (200 OK):
json{
  "success": true,
  "data": {
    "slots": [
      {
        "id": "SLOT123",
        "interviewerId": "INT001",
        "dateTime": "2025-12-18T09:00:00Z",
        "durationMinutes": 60,
        "status": "available"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 48,
      "pages": 3
    }
  }
}

5. Book Slot
Endpoint: POST /slots/{slotId}/book
Description: Book an available interview slot. Implements optimistic locking.
Request Body:
json{
  "candidateName": "John Doe",
  "candidateEmail": "john@example.com",
  "candidatePhone": "+1234567890",
  "notes": "Looking forward to the interview"
}
Response (201 Created):
json{
  "success": true,
  "data": {
    "bookingId": "BOOK456",
    "slotId": "SLOT123",
    "candidateName": "John Doe",
    "dateTime": "2025-12-18T09:00:00Z",
    "status": "confirmed",
    "confirmationCode": "CONF789"
  }
}
Error Responses:

404 Not Found: Slot doesn't exist
409 Conflict: Slot already booked (race condition)
422 Unprocessable Entity: Weekly limit exceeded
423 Locked: Slot temporarily locked by another user
500 Internal Server Error: Server error


Booking APIs
6. Get Booking Details
Endpoint: GET /bookings/{bookingId}
Description: Retrieve booking information.
Response (200 OK):
json{
  "success": true,
  "data": {
    "bookingId": "BOOK456",
    "slotId": "SLOT123",
    "candidateName": "John Doe",
    "candidateEmail": "john@example.com",
    "dateTime": "2025-12-18T09:00:00Z",
    "status": "confirmed",
    "interviewerId": "INT001",
    "createdAt": "2025-12-17T10:30:00Z"
  }
}

7. Reschedule Booking
Endpoint: PUT /bookings/{bookingId}/reschedule
Description: Change booking to a different slot. Releases old slot and books new one atomically.
Request Body:
json{
  "newSlotId": "SLOT789",
  "reason": "Scheduling conflict"
}
Response (200 OK):
json{
  "success": true,
  "data": {
    "bookingId": "BOOK456",
    "oldSlotId": "SLOT123",
    "newSlotId": "SLOT789",
    "newDateTime": "2025-12-19T14:00:00Z",
    "status": "confirmed"
  }
}
Error Responses:

404 Not Found: Booking or new slot not found
409 Conflict: New slot already booked
422 Unprocessable Entity: Rescheduling not allowed (e.g., past interview)
500 Internal Server Error: Server error


8. Cancel Booking
Endpoint: DELETE /bookings/{bookingId}
Description: Cancel a confirmed booking and release the slot.
Request Body:
json{
  "reason": "Unable to attend"
}
Response (200 OK):
json{
  "success": true,
  "data": {
    "bookingId": "BOOK456",
    "status": "cancelled",
    "slotReleased": true
  }
}

Health & Monitoring APIs
9. System Health Check
Endpoint: GET /health
Description: Check API health status.
Response (200 OK):
json{
  "status": "healthy",
  "timestamp": "2025-12-17T12:00:00Z",
  "services": {
    "database": "up",
    "cache": "up"
  }
}

Architecture & Design Patterns
1. Layered Architecture
┌─────────────────────────────────────┐
│     Presentation Layer (React)      │
│  - UI Components                    │
│  - State Management                 │
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│      API Layer (Express/Node)       │
│  - Route Handlers                   │
│  - Request Validation               │
│  - Response Formatting              │
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│     Business Logic Layer            │
│  - Services (SlotService, etc.)     │
│  - Business Rules                   │
│  - Validation Logic                 │
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│     Data Access Layer (DAO)         │
│  - Database Operations              │
│  - Transaction Management           │
│  - Query Optimization               │
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│         Database (MySQL)            │
└─────────────────────────────────────┘

2. Repository Pattern
Abstracts data access logic from business logic.
javascriptclass SlotRepository {
  async findAvailableSlots(filters) {
    const query = `
      SELECT * FROM interview_slots 
      WHERE status = 'available' 
      AND slot_datetime > NOW()
      ${filters.interviewerId ? 'AND interviewer_id = ?' : ''}
      ORDER BY slot_datetime ASC
      LIMIT ? OFFSET ?
    `;
    return await db.query(query, params);
  }

  async updateSlotWithVersion(slotId, status, currentVersion) {
    const result = await db.query(`
      UPDATE interview_slots 
      SET status = ?, version = version + 1, updated_at = NOW()
      WHERE id = ? AND version = ? AND status = 'available'
    `, [status, slotId, currentVersion]);
    
    return result.affectedRows > 0;
  }
}

3. Service Layer Pattern
Encapsulates business logic and orchestrates operations.
javascriptclass BookingService {
  constructor(slotRepo, bookingRepo, lockService) {
    this.slotRepo = slotRepo;
    this.bookingRepo = bookingRepo;
    this.lockService = lockService;
  }

  async bookSlot(slotId, candidateData) {
    return await db.transaction(async (trx) => {
      // 1. Acquire distributed lock
      const lockAcquired = await this.lockService.acquireLock(
        slotId, 
        5000
      );
      if (!lockAcquired) {
        throw new ConflictError('Slot is being booked by another user');
      }

      try {
        // 2. Validate slot availability
        const slot = await this.slotRepo.findById(slotId, trx);
        if (!slot || slot.status !== 'available') {
          throw new ConflictError('Slot no longer available');
        }

        // 3. Check weekly capacity
        await this.validateWeeklyCapacity(slot.interviewerId, slot.dateTime, trx);

        // 4. Update slot with optimistic lock
        const updated = await this.slotRepo.updateSlotWithVersion(
          slotId, 
          'booked', 
          slot.version,
          trx
        );
        
        if (!updated) {
          throw new ConflictError('Slot was modified by another user');
        }

        // 5. Create booking
        const booking = await this.bookingRepo.create({
          slotId,
          ...candidateData,
          status: 'confirmed'
        }, trx);

        // 6. Log history
        await this.bookingRepo.logHistory({
          bookingId: booking.id,
          action: 'created',
          newSlotId: slotId
        }, trx);

        return booking;
      } finally {
        await this.lockService.releaseLock(slotId);
      }
    });
  }

  async validateWeeklyCapacity(interviewerId, slotDateTime, trx) {
    const weekStart = getWeekStart(slotDateTime);
    const weekEnd = getWeekEnd(slotDateTime);
    
    const bookingCount = await this.bookingRepo.countByWeek(
      interviewerId, 
      weekStart, 
      weekEnd,
      trx
    );
    
    const availability = await this.availabilityRepo.findByInterviewer(
      interviewerId,
      trx
    );
    
    if (bookingCount >= availability.maxInterviewsPerWeek) {
      throw new ValidationError('Maximum interviews for this week reached');
    }
  }
}

4. Factory Pattern
Creates slot instances based on availability patterns.
javascriptclass SlotFactory {
  generateSlots(availability, startDate, endDate) {
    const slots = [];
    const currentDate = new Date(startDate);
    
    while (currentDate <= endDate) {
      const dayName = currentDate.toLocaleDateString('en-US', { 
        weekday: 'long' 
      });
      
      if (availability.daysOfWeek.includes(dayName)) {
        availability.timeSlots.forEach(time => {
          slots.push(this.createSlot(
            availability.interviewerId,
            currentDate,
            time,
            availability.durationMinutes
          ));
        });
      }
      
      currentDate.setDate(currentDate.getDate() + 1);
    }
    
    return slots;
  }

  createSlot(interviewerId, date, time, duration) {
    return {
      id: this.generateSlotId(),
      interviewerId,
      dateTime: this.combineDateTime(date, time),
      durationMinutes: duration,
      status: 'available',
      version: 1
    };
  }
}

5. Strategy Pattern
Different locking strategies for race condition handling.
javascriptclass LockStrategy {
  async acquireLock(resourceId, timeout) {
    throw new Error('Must implement acquireLock');
  }
  
  async releaseLock(resourceId) {
    throw new Error('Must implement releaseLock');
  }
}

class DatabaseLockStrategy extends LockStrategy {
  async acquireLock(resourceId, timeout) {
    const expiresAt = new Date(Date.now() + timeout);
    const result = await db.query(`
      INSERT INTO slot_locks (slot_id, locked_by, expires_at)
      VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE 
        locked_by = IF(expires_at < NOW(), VALUES(locked_by), locked_by),
        expires_at = IF(expires_at < NOW(), VALUES(expires_at), expires_at)
    `, [resourceId, this.sessionId, expiresAt]);
    
    return result.affectedRows > 0;
  }
}

class RedisLockStrategy extends LockStrategy {
  async acquireLock(resourceId, timeout) {
    return await redis.set(
      `lock:${resourceId}`,
      this.sessionId,
      'PX', timeout,
      'NX'
    );
  }
}

Error Handling
Error Response Format
All API errors follow a consistent format:
json{
  "success": false,
  "error": {
    "code": "SLOT_NOT_AVAILABLE",
    "message": "The selected slot is no longer available",
    "details": {
      "slotId": "SLOT123",
      "currentStatus": "booked"
    },
    "timestamp": "2025-12-17T12:00:00Z",
    "requestId": "req_abc123"
  }
}
Error Classes
javascriptclass AppError extends Error {
  constructor(message, statusCode, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
  }
}

class ValidationError extends AppError {
  constructor(message, details) {
    super(message, 400, 'VALIDATION_ERROR');
    this.details = details;
  }
}

class ConflictError extends AppError {
  constructor(message, details) {
    super(message, 409, 'CONFLICT_ERROR');
    this.details = details;
  }
}

class NotFoundError extends AppError {
  constructor(resource) {
    super(`${resource} not found`, 404, 'NOT_FOUND');
  }
}

class CapacityError extends AppError {
  constructor(message) {
    super(message, 422, 'CAPACITY_EXCEEDED');
  }
}
Global Error Handler Middleware
javascriptconst errorHandler = (err, req, res, next) => {
  // Log error
  logger.error({
    error: err.message,
    stack: err.stack,
    requestId: req.id,
    path: req.path,
    method: req.method
  });

  // Handle operational errors
  if (err.isOperational) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        timestamp: new Date().toISOString(),
        requestId: req.id
      }
    });
  }

  // Handle database errors
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({
      success: false,
      error: {
        code: 'DUPLICATE_ENTRY',
        message: 'Resource already exists',
        timestamp: new Date().toISOString(),
        requestId: req.id
      }
    });
  }

  // Default error response
  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      timestamp: new Date().toISOString(),
      requestId: req.id
    }
  });
};
Error Handling in Services
javascriptclass BookingService {
  async bookSlot(slotId, candidateData) {
    try {
      // Validate input
      if (!candidateData.email || !candidateData.name) {
        throw new ValidationError('Missing required fields', {
          required: ['name', 'email'],
          provided: Object.keys(candidateData)
        });
      }

      // Business logic
      const booking = await this.performBooking(slotId, candidateData);
      return booking;

    } catch (error) {
      if (error instanceof AppError) {
        throw error; // Re-throw operational errors
      }

      // Log unexpected errors
      logger.error('Unexpected error in bookSlot', {
        error: error.message,
        stack: error.stack,
        slotId,
        candidateData
      });

      throw new AppError(
        'Failed to complete booking',
        500,
        'BOOKING_FAILED'
      );
    }
  }
}

Race Condition Handling
Problem Scenarios

Double Booking: Two users book the same slot simultaneously
Capacity Overflow: Multiple bookings exceed weekly limit
Lost Updates: Concurrent modifications overwrite each other

Solution Approaches
1. Optimistic Locking
Uses version numbers to detect conflicts.
javascriptasync function bookSlotWithOptimisticLock(slotId, candidateData) {
  const maxRetries = 3;
  let attempt = 0;

  while (attempt < maxRetries) {
    try {
      const slot = await db.query(
        'SELECT * FROM interview_slots WHERE id = ?',
        [slotId]
      );

      if (slot.status !== 'available') {
        throw new ConflictError('Slot not available');
      }

      const currentVersion = slot.version;

      // Atomic update with version check
      const result = await db.query(`
        UPDATE interview_slots 
        SET status = 'booked', 
            version = version + 1,
            updated_at = NOW()
        WHERE id = ? 
          AND version = ? 
          AND status = 'available'
      `, [slotId, currentVersion]);

      if (result.affectedRows === 0) {
        // Version mismatch or status changed
        attempt++;
        await sleep(100 * attempt); // Exponential backoff
        continue;
      }

      // Create booking
      const booking = await createBooking(slotId, candidateData);
      return booking;

    } catch (error) {
      if (attempt === maxRetries - 1) {
        throw new ConflictError(
          'Unable to book slot due to concurrent modifications'
        );
      }
      attempt++;
    }
  }
}
2. Pessimistic Locking (Database)
Acquires exclusive lock before modification.
javascriptasync function bookSlotWithPessimisticLock(slotId, candidateData) {
  return await db.transaction(async (trx) => {
    // SELECT ... FOR UPDATE acquires row lock
    const slot = await trx.raw(`
      SELECT * FROM interview_slots 
      WHERE id = ? 
      FOR UPDATE
    `, [slotId]);

    if (slot.status !== 'available') {
      throw new ConflictError('Slot not available');
    }

    // Other transactions wait here
    await trx('interview_slots')
      .where('id', slotId)
      .update({
        status: 'booked',
        updated_at: trx.fn.now()
      });

    const booking = await trx('bookings').insert({
      id: generateId(),
      slot_id: slotId,
      ...candidateData
    });

    return booking;
  });
}
3. Distributed Locking (Redis)
For multi-server deployments.
javascriptclass RedisLockManager {
  constructor(redisClient) {
    this.redis = redisClient;
  }

  async acquireLock(key, ttl = 5000) {
    const lockKey = `lock:${key}`;
    const lockValue = uuidv4();
    const acquired = await this.redis.set(
      lockKey,
      lockValue,
      'PX', ttl,
      'NX'
    );

    if (!acquired) {
      return null;
    }

    return {
      key: lockKey,
      value: lockValue,
      release: async () => {
        // Lua script for atomic release
        const script = `
          if redis.call("get", KEYS[1]) == ARGV[1] then
            return redis.call("del", KEYS[1])
          else
            return 0
          end
        `;
        await this.redis.eval(script, 1, lockKey, lockValue);
      }
    };
  }
}

async function bookSlotWithRedisLock(slotId, candidateData) {
  const lockManager = new RedisLockManager(redis);
  const lock = await lockManager.acquireLock(`slot:${slotId}`, 5000);

  if (!lock) {
    throw new ConflictError('Slot is being booked by another user');
  }

  try {
    // Protected critical section
    const slot = await db.query(
      'SELECT * FROM interview_slots WHERE id = ?',
      [slotId]
    );

    if (slot.status !== 'available') {
      throw new ConflictError('Slot not available');
    }

    await db.query(
      'UPDATE interview_slots SET status = ? WHERE id = ?',
      ['booked', slotId]
    );

    const booking = await createBooking(slotId, candidateData);
    return booking;

  } finally {
    await lock.release();
  }
}
4. Queue-Based Approach
Serializes concurrent requests.
javascriptclass BookingQueue {
  constructor() {
    this.queues = new Map();
  }

  async enqueue(slotId, operation) {
    if (!this.queues.has(slotId)) {
      this.queues.set(slotId, Promise.resolve());
    }

    const queue = this.queues.get(slotId);
    
    const promise = queue.then(() => operation());
    this.queues.set(slotId, promise);

    try {
      return await promise;
    } finally {
      // Clean up if queue is empty
      if (this.queues.get(slotId) === promise) {
        this.queues.delete(slotId);
      }
    }
  }
}

const bookingQueue = new BookingQueue();

async function bookSlot(slotId, candidateData) {
  return await bookingQueue.enqueue(slotId, async () => {
    // Only one booking per slot executes at a time
    const slot = await getSlot(slotId);
    
    if (slot.status !== 'available') {
      throw new ConflictError('Slot not available');
    }

    return await performBooking(slotId, candidateData);
  });
}
5. Capacity Validation with Locking
Prevents exceeding weekly limits.
javascriptasync function validateAndBookWithCapacity(slotId, candidateData) {
  return await db.transaction(async (trx) => {
    const slot = await trx('interview_slots')
      .where('id', slotId)
      .forUpdate()
      .first();

    if (!slot || slot.status !== 'available') {
      throw new ConflictError('Slot not available');
    }

    // Lock interviewer row to count bookings
    const interviewer = await trx('interviewer_availability')
      .where('interviewer_id', slot.interviewer_id)
      .forUpdate()
      .first();

    const weekStart = getWeekStart(slot.slot_datetime);
    const weekEnd = getWeekEnd(slot.slot_datetime);

    // Count existing bookings in the week
    const weekBookings = await trx('bookings')
      .join('interview_slots', 'bookings.slot_id', 'interview_slots.i
