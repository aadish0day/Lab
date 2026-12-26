FROM python:3.13-alpine

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CYBERLAB_ROOT=/cyberlab \
    HOST=0.0.0.0 \
    PORT=8800

RUN apk add --no-cache docker-cli docker-cli-compose docker-cli-buildx

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY static ./static
COPY test_backend*.py .

EXPOSE 8800

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8800"]
