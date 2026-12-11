FROM php:7.0-apache
MAINTAINER jose nazario <jose@monkey.org>
LABEL version="1.0" description="lfi-labs Docker image"

# Debian stretch is EOL: its packages now live on archive.debian.org
RUN echo "deb http://archive.debian.org/debian stretch main" > /etc/apt/sources.list && \
  apt-get -qq -o Acquire::Check-Valid-Until=false update && \
  apt-get install -y --allow-unauthenticated whois

COPY . /var/www/html

# docker build -t lfi-labs .
# docker run -p 8080:80 lfi-labs

# % docker ps
# CONTAINER ID        IMAGE               COMMAND                  CREATED              STATUS              PORTS                  NAMES
# a7d9efa998bf        lfi-labs            "/bin/sh -c '/usr/..."   About a minute ago   Up About a minute   0.0.0.0:8080->80/tcp   keen_shirley
# % docker exec -it a7d9efa998bf /bin/bash
