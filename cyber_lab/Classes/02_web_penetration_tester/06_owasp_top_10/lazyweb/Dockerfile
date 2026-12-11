FROM php:7.2-apache

# Debian buster is EOL: its packages now live on archive.debian.org
RUN echo "deb http://archive.debian.org/debian buster main" > /etc/apt/sources.list && apt-get -o Acquire::Check-Valid-Until=false update
RUN docker-php-ext-install mysqli pdo_mysql
RUN docker-php-ext-install mysqli && docker-php-ext-enable mysqli

COPY . /var/www/html/
WORKDIR /var/www/html/
RUN a2enmod rewrite
RUN chmod 0777 /var/www/html/user/avatar
RUN chmod 0777 /var/www/html/templates_c