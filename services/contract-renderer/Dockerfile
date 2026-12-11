FROM python:3.11-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer fonts-dejavu-core fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home renderer
WORKDIR /app
COPY server.py .
USER renderer
EXPOSE 8080
CMD ["python", "server.py"]
