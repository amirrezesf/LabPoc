from pathlib import Path
import boto3
from botocore.client import Config
from django.conf import settings


def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.MINIO_ENDPOINT,
        aws_access_key_id=settings.MINIO_ACCESS_KEY,
        aws_secret_access_key=settings.MINIO_SECRET_KEY,
        config=Config(signature_version="s3v4"),
        region_name="us-east-1",
    )


def _local_path(object_key: str) -> Path:
    media_root = Path(settings.MEDIA_ROOT).resolve()
    target = (media_root / object_key.lstrip("/")).resolve()
    if media_root not in target.parents and target != media_root:
        raise ValueError("Invalid local storage object key.")
    return target


def upload_report_image(file_obj, object_key: str, content_type: str) -> str:
    if getattr(settings, "USE_LOCAL_STORAGE", False):
        dest = _local_path(object_key)
        dest.parent.mkdir(parents=True, exist_ok=True)
        if hasattr(file_obj, "seek"):
            file_obj.seek(0)
        with open(dest, "wb") as out:
            out.write(file_obj.read())
        return object_key

    client = get_s3_client()
    client.upload_fileobj(
        file_obj,
        settings.MINIO_BUCKET,
        object_key,
        ExtraArgs={"ContentType": content_type or "image/jpeg"},
    )
    return object_key


def download_report_image(object_key: str) -> bytes:
    if getattr(settings, "USE_LOCAL_STORAGE", False):
        return _local_path(object_key).read_bytes()

    client = get_s3_client()
    response = client.get_object(Bucket=settings.MINIO_BUCKET, Key=object_key)
    return response["Body"].read()


def delete_report_objects(keys: list[str]) -> None:
    if not keys:
        return
    if getattr(settings, "USE_LOCAL_STORAGE", False):
        for k in keys:
            path = _local_path(k)
            if path.exists():
                path.unlink()
        return

    client = get_s3_client()
    client.delete_objects(
        Bucket=settings.MINIO_BUCKET,
        Delete={"Objects": [{"Key": k} for k in keys]},
    )
