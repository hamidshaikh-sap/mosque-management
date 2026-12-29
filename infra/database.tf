resource "aws_db_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_db_parameter_group" "main" {
  name_prefix = "${local.name}-"
  family      = "postgres18"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  # Slow queries are recorded without the values that people typed.
  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
  parameter {
    name  = "log_parameter_max_length"
    value = "0"
  }
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_db_instance" "main" {
  identifier     = local.name
  engine         = "postgres"
  engine_version = "18"
  instance_class = var.database_class

  # A second copy in the other zone takes over by itself.
  multi_az               = true
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.tier["database"].id]
  publicly_accessible    = false
  parameter_group_name   = aws_db_parameter_group.main.name

  storage_type          = "gp3"
  storage_encrypted     = true
  allocated_storage     = 30
  max_allocated_storage = 200

  # The host makes and keeps this password. It never appears here or in the state.
  username                    = "network_admin"
  manage_master_user_password = true

  # Any moment of the last 35 days can be restored to a new, separate server.
  backup_retention_period   = 35
  delete_automated_backups  = false
  copy_tags_to_snapshot     = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "${local.name}-final"
  deletion_protection       = true

  # Early on Tuesday (UTC), far from Jumu'ah and outside the backup.
  backup_window                   = "01:00-01:30"
  maintenance_window              = "tue:02:00-tue:03:00"
  auto_minor_version_upgrade      = true
  apply_immediately               = false
  enabled_cloudwatch_logs_exports = ["postgresql"]
}
