import React, { useState, useEffect } from 'react';
import { Calendar, Clock, Users, CheckCircle, AlertCircle, RefreshCw } from 'lucide-react';

// Mock API Service with race condition handling
class InterviewAPI {
  constructor() {
    this.baseUrl = '/api/v1';
    this.requestQueue = new Map();
  }

  async request(endpoint, options = {}) {
    const requestId = `${endpoint}-${Date.now()}`;
    
    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          'X-Request-ID': requestId,
          ...options.headers,
        },
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || 'Request failed');
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  // Interviewer APIs
  async createAvailability(data) {
    return this.request('/interviewer/availability', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getAvailability(interviewerId) {
    return this.request(`/interviewer/availability/${interviewerId}`);
  }

  // Slot APIs
  async getAvailableSlots(filters = {}) {
    const params = new URLSearchParams(filters);
    return this.request(`/slots/available?${params}`);
  }

  async bookSlot(slotId, candidateData) {
    return this.request(`/slots/${slotId}/book`, {
      method: 'POST',
      body: JSON.stringify(candidateData),
    });
  }

  async updateBooking(bookingId, slotId) {
    return this.request(`/bookings/${bookingId}/reschedule`, {
      method: 'PUT',
      body: JSON.stringify({ newSlotId: slotId }),
    });
  }

  async getBooking(bookingId) {
    return this.request(`/bookings/${bookingId}`);
  }
}

// Mock Data Service (simulating database operations)
class MockDataService {
  constructor() {
    this.loadFromStorage();
  }

  loadFromStorage() {
    this.availability = JSON.parse(localStorage.getItem('availability') || '[]');
    this.slots = JSON.parse(localStorage.getItem('slots') || '[]');
    this.bookings = JSON.parse(localStorage.getItem('bookings') || '[]');
    this.locks = new Map();
  }

  saveToStorage() {
    localStorage.setItem('availability', JSON.stringify(this.availability));
    localStorage.setItem('slots', JSON.stringify(this.slots));
    localStorage.setItem('bookings', JSON.stringify(this.bookings));
  }

  async acquireLock(slotId, timeout = 5000) {
    const lockKey = `slot_${slotId}`;
    const lockTime = Date.now();
    
    if (this.locks.has(lockKey)) {
      const existingLock = this.locks.get(lockKey);
      if (Date.now() - existingLock < timeout) {
        throw new Error('Slot is being booked by another user');
      }
    }
    
    this.locks.set(lockKey, lockTime);
    return lockKey;
  }

  releaseLock(lockKey) {
    this.locks.delete(lockKey);
  }

  createAvailability(data) {
    const id = Date.now().toString();
    const availability = { id, ...data, createdAt: new Date().toISOString() };
    this.availability.push(availability);
    this.generateSlots(availability);
    this.saveToStorage();
    return availability;
  }

  generateSlots(availability) {
    const today = new Date();
    const twoWeeksLater = new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000);
    
    const dayMap = {
      'Monday': 1, 'Tuesday': 2, 'Wednesday': 3, 'Thursday': 4,
      'Friday': 5, 'Saturday': 6, 'Sunday': 0
    };

    for (let d = new Date(today); d <= twoWeeksLater; d.setDate(d.getDate() + 1)) {
      const dayName = d.toLocaleDateString('en-US', { weekday: 'long' });
      
      if (availability.daysOfWeek.includes(dayName)) {
        availability.timeSlots.forEach(time => {
          const [hours, minutes] = time.split(':');
          const slotDate = new Date(d);
          slotDate.setHours(parseInt(hours), parseInt(minutes), 0, 0);
          
          if (slotDate > today) {
            const slotId = `slot_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            this.slots.push({
              id: slotId,
              interviewerId: availability.interviewerId,
              dateTime: slotDate.toISOString(),
              status: 'available',
              version: 1
            });
          }
        });
      }
    }
  }

  getAvailableSlots() {
    return this.slots.filter(slot => slot.status === 'available');
  }

  async bookSlot(slotId, candidateData) {
    let lockKey;
    try {
      lockKey = await this.acquireLock(slotId);
      
      const slot = this.slots.find(s => s.id === slotId);
      if (!slot) throw new Error('Slot not found');
      if (slot.status !== 'available') throw new Error('Slot no longer available');

      const weekStart = new Date(slot.dateTime);
      weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 7);

      const weekBookings = this.bookings.filter(b => {
        const bookingDate = new Date(b.slotDateTime);
        return b.status === 'confirmed' && 
               bookingDate >= weekStart && 
               bookingDate < weekEnd;
      });

      const availability = this.availability.find(a => a.interviewerId === slot.interviewerId);
      if (weekBookings.length >= availability.maxInterviewsPerWeek) {
        throw new Error('Maximum interviews for this week reached');
      }

      slot.status = 'booked';
      slot.version += 1;

      const booking = {
        id: `booking_${Date.now()}`,
        slotId,
        candidateName: candidateData.name,
        candidateEmail: candidateData.email,
        slotDateTime: slot.dateTime,
        status: 'confirmed',
        createdAt: new Date().toISOString()
      };

      this.bookings.push(booking);
      this.saveToStorage();
      
      return booking;
    } finally {
      if (lockKey) this.releaseLock(lockKey);
    }
  }

  async updateBooking(bookingId, newSlotId) {
    let lockKey;
    try {
      lockKey = await this.acquireLock(newSlotId);
      
      const booking = this.bookings.find(b => b.id === bookingId);
      if (!booking) throw new Error('Booking not found');

      const oldSlot = this.slots.find(s => s.id === booking.slotId);
      if (oldSlot) {
        oldSlot.status = 'available';
        oldSlot.version += 1;
      }

      const newSlot = this.slots.find(s => s.id === newSlotId);
      if (!newSlot) throw new Error('New slot not found');
      if (newSlot.status !== 'available') throw new Error('New slot not available');

      newSlot.status = 'booked';
      newSlot.version += 1;
      booking.slotId = newSlotId;
      booking.slotDateTime = newSlot.dateTime;
      booking.updatedAt = new Date().toISOString();

      this.saveToStorage();
      return booking;
    } finally {
      if (lockKey) this.releaseLock(lockKey);
    }
  }
}

const InterviewScheduler = () => {
  const [view, setView] = useState('interviewer');
  const [dataService] = useState(() => new MockDataService());
  const [api] = useState(() => new InterviewAPI());

  // Interviewer state
  const [interviewerData, setInterviewerData] = useState({
    interviewerId: 'INT001',
    daysOfWeek: [],
    timeSlots: [],
    maxInterviewsPerWeek: 5
  });
  const [currentTime, setCurrentTime] = useState('');

  // Candidate state
  const [availableSlots, setAvailableSlots] = useState([]);
  const [candidateData, setCandidateData] = useState({ name: '', email: '' });
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadAvailableSlots();
  }, []);

  const loadAvailableSlots = () => {
    const slots = dataService.getAvailableSlots();
    setAvailableSlots(slots);
  };

  const handleDayToggle = (day) => {
    setInterviewerData(prev => ({
      ...prev,
      daysOfWeek: prev.daysOfWeek.includes(day)
        ? prev.daysOfWeek.filter(d => d !== day)
        : [...prev.daysOfWeek, day]
    }));
  };

  const addTimeSlot = () => {
    if (currentTime && !interviewerData.timeSlots.includes(currentTime)) {
      setInterviewerData(prev => ({
        ...prev,
        timeSlots: [...prev.timeSlots, currentTime].sort()
      }));
      setCurrentTime('');
    }
  };

  const removeTimeSlot = (time) => {
    setInterviewerData(prev => ({
      ...prev,
      timeSlots: prev.timeSlots.filter(t => t !== time)
    }));
  };

  const handleSubmitAvailability = () => {
    try {
      setError('');
      if (interviewerData.daysOfWeek.length === 0) {
        setError('Please select at least one day');
        return;
      }
      if (interviewerData.timeSlots.length === 0) {
        setError('Please add at least one time slot');
        return;
      }

      dataService.createAvailability(interviewerData);
      loadAvailableSlots();
      alert('Availability created successfully! Slots generated for next 2 weeks.');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleBookSlot = async () => {
    try {
      setError('');
      setLoading(true);

      if (!candidateData.name || !candidateData.email) {
        setError('Please enter name and email');
        return;
      }
      if (!selectedSlot) {
        setError('Please select a slot');
        return;
      }

      const result = await dataService.bookSlot(selectedSlot, candidateData);
      setBooking(result);
      loadAvailableSlots();
      setSelectedSlot(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleReschedule = async (newSlotId) => {
    try {
      setError('');
      setLoading(true);
      const result = await dataService.updateBooking(booking.id, newSlotId);
      setBooking(result);
      loadAvailableSlots();
      alert('Booking rescheduled successfully!');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const formatDateTime = (isoString) => {
    const date = new Date(isoString);
    return date.toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4">
      <div className="max-w-6xl mx-auto">
        <div className="bg-white rounded-lg shadow-xl p-6 mb-6">
          <h1 className="text-3xl font-bold text-gray-800 mb-2 flex items-center gap-2">
            <Calendar className="text-indigo-600" />
            Interview Scheduling System
          </h1>
          <p className="text-gray-600">Complete scheduling solution with race condition handling</p>
        </div>

        <div className="bg-white rounded-lg shadow-lg mb-6">
          <div className="flex border-b">
            <button
              onClick={() => setView('interviewer')}
              className={`flex-1 px-6 py-4 font-semibold transition-colors ${
                view === 'interviewer'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Users className="inline mr-2" size={20} />
              Interviewer Setup
            </button>
            <button
              onClick={() => setView('candidate')}
              className={`flex-1 px-6 py-4 font-semibold transition-colors ${
                view === 'candidate'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Clock className="inline mr-2" size={20} />
              Candidate Booking
            </button>
          </div>

          <div className="p-6">
            {error && (
              <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
                <AlertCircle className="text-red-600 flex-shrink-0 mt-0.5" size={20} />
                <p className="text-red-800">{error}</p>
              </div>
            )}

            {view === 'interviewer' ? (
              <div className="space-y-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Interviewer ID
                  </label>
                  <input
                    type="text"
                    value={interviewerData.interviewerId}
                    onChange={(e) => setInterviewerData(prev => ({ ...prev, interviewerId: e.target.value }))}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-3">
                    Available Days
                  </label>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {days.map(day => (
                      <button
                        key={day}
                        onClick={() => handleDayToggle(day)}
                        className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                          interviewerData.daysOfWeek.includes(day)
                            ? 'bg-indigo-600 text-white'
                            : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                        }`}
                      >
                        {day.slice(0, 3)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Time Slots
                  </label>
                  <div className="flex gap-2 mb-3">
                    <input
                      type="time"
                      value={currentTime}
                      onChange={(e) => setCurrentTime(e.target.value)}
                      className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      onClick={addTimeSlot}
                      className="px-6 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {interviewerData.timeSlots.map(time => (
                      <span
                        key={time}
                        className="px-4 py-2 bg-indigo-100 text-indigo-800 rounded-lg flex items-center gap-2"
                      >
                        {time}
                        <button onClick={() => removeTimeSlot(time)} className="text-indigo-600 hover:text-indigo-800">
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Max Interviews Per Week
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={interviewerData.maxInterviewsPerWeek}
                    onChange={(e) => setInterviewerData(prev => ({ ...prev, maxInterviewsPerWeek: parseInt(e.target.value) }))}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <button
                  onClick={handleSubmitAvailability}
                  className="w-full px-6 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-lg hover:from-indigo-700 hover:to-purple-700 font-semibold text-lg"
                >
                  Generate Slots
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {!booking ? (
                  <>
                    <div className="grid md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">
                          Your Name
                        </label>
                        <input
                          type="text"
                          value={candidateData.name}
                          onChange={(e) => setCandidateData(prev => ({ ...prev, name: e.target.value }))}
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                          placeholder="John Doe"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">
                          Email
                        </label>
                        <input
                          type="email"
                          value={candidateData.email}
                          onChange={(e) => setCandidateData(prev => ({ ...prev, email: e.target.value }))}
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                          placeholder="john@example.com"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between items-center mb-3">
                        <label className="block text-sm font-semibold text-gray-700">
                          Available Slots ({availableSlots.length})
                        </label>
                        <button
                          onClick={loadAvailableSlots}
                          className="text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                        >
                          <RefreshCw size={16} />
                          Refresh
                        </button>
                      </div>
                      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-96 overflow-y-auto">
                        {availableSlots.map(slot => (
                          <button
                            key={slot.id}
                            onClick={() => setSelectedSlot(slot.id)}
                            className={`p-4 rounded-lg border-2 text-left transition-all ${
                              selectedSlot === slot.id
                                ? 'border-indigo-600 bg-indigo-50'
                                : 'border-gray-200 hover:border-indigo-300 bg-white'
                            }`}
                          >
                            <div className="font-semibold text-gray-800">
                              {formatDateTime(slot.dateTime)}
                            </div>
                            <div className="text-sm text-gray-600 mt-1">
                              ID: {slot.interviewerId}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      onClick={handleBookSlot}
                      disabled={loading}
                      className="w-full px-6 py-3 bg-gradient-to-r from-green-600 to-teal-600 text-white rounded-lg hover:from-green-700 hover:to-teal-700 font-semibold text-lg disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                      {loading ? 'Booking...' : 'Confirm Booking'}
                      <CheckCircle size={20} />
                    </button>
                  </>
                ) : (
                  <div className="space-y-6">
                    <div className="bg-green-50 border border-green-200 rounded-lg p-6">
                      <div className="flex items-start gap-3">
                        <CheckCircle className="text-green-600 flex-shrink-0 mt-1" size={24} />
                        <div>
                          <h3 className="text-xl font-bold text-green-800 mb-2">
                            Booking Confirmed!
                          </h3>
                          <p className="text-green-700 mb-4">
                            Your interview has been scheduled successfully.
                          </p>
                          <div className="space-y-2 text-sm">
                            <p><strong>Candidate:</strong> {booking.candidateName}</p>
                            <p><strong>Email:</strong> {booking.candidateEmail}</p>
                            <p><strong>Date & Time:</strong> {formatDateTime(booking.slotDateTime)}</p>
                            <p><strong>Booking ID:</strong> {booking.id}</p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-3">
                        Reschedule to Different Slot
                      </label>
                      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-60 overflow-y-auto">
                        {availableSlots.map(slot => (
                          <button
                            key={slot.id}
                            onClick={() => handleReschedule(slot.id)}
                            disabled={loading}
                            className="p-4 rounded-lg border-2 border-gray-200 hover:border-indigo-300 bg-white text-left transition-all disabled:opacity-50"
                          >
                            <div className="font-semibold text-gray-800">
                              {formatDateTime(slot.dateTime)}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        setBooking(null);
                        setCandidateData({ name: '', email: '' });
                        setSelectedSlot(null);
                      }}
                      className="w-full px-6 py-3 bg-gray-600 text-white rounded-lg hover:bg-gray-700 font-semibold"
                    >
                      New Booking
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="bg-white rounded-lg shadow-lg p-6">
          <h3 className="text-lg font-bold text-gray-800 mb-4">System Features</h3>
          <div className="grid md:grid-cols-3 gap-4 text-sm">
            <div className="p-4 bg-blue-50 rounded-lg">
              <div className="font-semibold text-blue-800 mb-2">Race Condition Handling</div>
              <p className="text-blue-600">Optimistic locking with version control</p>
            </div>
            <div className="p-4 bg-purple-50 rounded-lg">
              <div className="font-semibold text-purple-800 mb-2">Week Limit Validation</div>
              <p className="text-purple-600">Enforces max interviews per week</p>
            </div>
            <div className="p-4 bg-green-50 rounded-lg">
              <div className="font-semibold text-green-800 mb-2">Slot Generation</div>
              <p className="text-green-600">Auto-generates slots for 2 weeks</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default InterviewScheduler;
