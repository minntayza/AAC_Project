# Stage 1: Build React/Vite frontend
FROM node:20-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Python/Flask backend serving API + built frontend
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=5001

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py ai_module.py db.py wsgi.py ./
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

EXPOSE 5001

CMD ["sh", "-c", "gunicorn wsgi:application --bind 0.0.0.0:${PORT:-5001} --workers 2 --threads 4 --timeout 120"]
