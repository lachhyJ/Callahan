FROM python:3.12-alpine
RUN apk add --no-cache openssh-client
WORKDIR /app
COPY trigger_server.py .
ENTRYPOINT ["python", "trigger_server.py"]
