#!/bin/sh
# Certificados TLS y llave interna del replica set para el entorno con Docker (servicio certs). Repetible:
# si ya existen, no los toca. En producción real use certificados de su propia autoridad o los de Atlas.
set -eu
cd /certs
command -v openssl >/dev/null || apk add --no-cache openssl >/dev/null

if [ ! -f keyfile ]; then
  openssl rand -base64 756 > keyfile
fi

if [ ! -f mongo.pem ]; then
  openssl req -x509 -newkey rsa:3072 -nodes -days 825 -subj "/CN=Camaronera CA local" \
    -keyout ca.key -out ca.pem 2>/dev/null
  openssl req -newkey rsa:3072 -nodes -subj "/CN=mongo" -keyout mongo.key -out mongo.csr 2>/dev/null
  printf 'subjectAltName=DNS:mongo,DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth,clientAuth\n' > ext.cnf
  openssl x509 -req -in mongo.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 825 -extfile ext.cnf -out mongo.crt 2>/dev/null
  cat mongo.crt mongo.key > mongo.pem
  rm -f mongo.csr mongo.crt mongo.key ext.cnf ca.srl ca.key
  echo "Certificados creados (la clave de la autoridad se descarta)."
fi

# mongod corre como el usuario 999 de la imagen oficial; la API solo necesita leer ca.pem.
chown 999:999 keyfile mongo.pem
chmod 400 keyfile mongo.pem
chmod 444 ca.pem
