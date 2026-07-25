# 🩺 Doctor-Appointment-Booking-System

A full-stack Doctor Appointment Booking System built using the MERN Stack that enables patients to book appointments with doctors, doctors to manage their schedules, and administrators to manage the entire healthcare platform.

The system includes secure authentication, appointment scheduling, doctor availability management, online payment integration using Razorpay, image uploads through Cloudinary, and role-based dashboards for Users, Doctors, and Admins.

---

# 🚀 Features

## 👤 User Module

- User Registration
- Secure Login using JWT
- View Doctor Profiles
- Search Doctors
- Book Appointments
- Cancel Appointments
- Online Payment using Razorpay
- View Appointment History
- Edit User Profile
- Upload Profile Picture

---

## 👨‍⚕️ Doctor Module

- Doctor Login
- View Upcoming Appointments
- Manage Availability
- Update Profile
- View Earnings
- Dashboard Analytics
- Appointment Management

---

## 👨‍💼 Admin Module

- Admin Login
- Dashboard
- Add New Doctors
- Manage Doctors
- View All Appointments
- Change Doctor Availability
- Platform Management

---

# 🏗️ Project Architecture

```
                 React Frontend
                      │
                      │
             REST API (Express)
                      │
             JWT Authentication
                      │
                 Node.js Backend
                      │
                 MongoDB Database
                      │
        Cloudinary + Razorpay APIs
```

---

# 🛠️ Tech Stack

## Frontend

- React.js
- Vite
- Tailwind CSS
- React Router
- Axios
- React Toastify

## Backend

- Node.js
- Express.js
- MongoDB
- Mongoose
- JWT Authentication
- Bcrypt
- Multer
- Cloudinary
- Razorpay

## Database

- MongoDB Atlas

---

# 📂 Folder Structure

```
Doctor Appointment Booking System
│
├── frontend
│   ├── src
│   ├── public
│   └── package.json
│
├── admin
│   ├── src
│   ├── public
│   └── package.json
│
├── backend
│   ├── controllers
│   ├── routes
│   ├── models
│   ├── middlewares
│   ├── config
│   ├── server.js
│   └── package.json
│
└── README.md
```

---

# 🔐 Authentication

The application uses JSON Web Tokens (JWT) for secure authentication.

Different roles include:

- User
- Doctor
- Admin

Each role has protected routes and access permissions.

---

# 💳 Payment Integration

The project integrates Razorpay for secure online payments.

Features include:

- Online Appointment Payment
- Payment Verification
- Secure Transaction Flow

---

# ☁️ Cloudinary Integration

Cloudinary is used to store:

- Doctor Images
- User Profile Images

This keeps the server lightweight while allowing fast image delivery.

---

# 📦 Installation

## Clone Repository

```bash
git clone https://github.com/s4chin-coder/Doctor-Appointment-Booking-System.git
```

Move into the project

```bash
cd doctor-appointment-booking-system
```

---

## Install Backend

```bash
cd backend

npm install
```

Start backend

```bash
npm run server
```

---

## Install Frontend

```bash
cd frontend

npm install
```

Start frontend

```bash
npm run dev
```

---

## Install Admin Panel

```bash
cd admin

npm install
```

Start admin panel

```bash
npm run dev
```

---

# 🔑 Environment Variables

Backend

```
MONGODB_URI=

JWT_SECRET=

CLOUDINARY_NAME=

CLOUDINARY_API_KEY=

CLOUDINARY_SECRET_KEY=

RAZORPAY_KEY_ID=

RAZORPAY_KEY_SECRET=
```

---

# 📋 Appointment Workflow

1. User registers/login.
2. User browses doctors.
3. User selects available slot.
4. Appointment gets created.
5. User completes payment.
6. Doctor receives appointment.
7. Doctor manages appointment.
8. Admin can monitor all activities.

---

# 📊 Database Collections

- Users
- Doctors
- Appointments

---

# REST API

Examples

### User APIs

- Register User
- Login User
- Get Profile
- Update Profile
- Book Appointment
- Cancel Appointment
- Verify Payment

### Doctor APIs

- Login
- Dashboard
- Appointment List
- Update Profile
- Change Availability

### Admin APIs

- Login
- Dashboard
- Add Doctor
- All Doctors
- Appointments List

---

# Future Improvements

- Email Notifications
- Video Consultation
- Chat with Doctor
- Medical Records
- Prescription Generation
- Google Login
- SMS Notifications
- Multi-language Support
- AI-based Doctor Recommendation
- Appointment Reminder System

---

# Learning Outcomes

During this project I learned:

- Full Stack MERN Development
- REST API Development
- MongoDB Database Design
- JWT Authentication
- Role-Based Access Control
- File Upload using Multer
- Cloudinary Integration
- Razorpay Payment Gateway
- State Management in React
- Express Middleware
- API Security
- Deployment Workflow

---

# Author

**Sachin Tomar**

B.Tech Mathematics & Computing

National Institute of Technology Kurukshetra


---

# License

This project is developed for educational purposes.
