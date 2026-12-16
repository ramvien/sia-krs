# MySQL 8.0 + konfigurasi proyek. my.cnf disalin ke dalam image (bukan di-mount dari disk Windows),
# karena file yang di-mount dari NTFS terbaca "world-writable" dan DIABAIKAN oleh MySQL.
FROM mysql:8.0
COPY conf/my.cnf /etc/mysql/conf.d/sia.cnf
RUN chmod 644 /etc/mysql/conf.d/sia.cnf

# mysqlbinlog (untuk PITR) tidak ada di image resmi, diambil dari paket client MySQL
RUN set -eux; \
    microdnf install -y cpio; \
    cd /tmp; \
    curl -fsSL -o client.rpm "https://repo.mysql.com/yum/mysql-8.0-community/el/9/$(uname -m)/mysql-community-client-${MYSQL_VERSION}.$(uname -m).rpm"; \
    rpm --import /etc/pki/rpm-gpg/RPM-GPG-KEY-mysql; \
    rpm -K client.rpm; \
    rpm2cpio client.rpm | cpio -idm ./usr/bin/mysqlbinlog; \
    install -m 755 usr/bin/mysqlbinlog /usr/bin/mysqlbinlog; \
    rm -rf client.rpm usr; \
    microdnf clean all; \
    mysqlbinlog --version
