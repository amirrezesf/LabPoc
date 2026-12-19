from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter
from django.conf import settings
from analysis import views
from licensing import views as licensing_views

router = DefaultRouter()
router.register(r"jobs", views.AnalysisJobViewSet, basename="analysis-job")

urlpatterns = [
    path("admin/", admin.site.urls),
    path("license-status", licensing_views.license_status, name="license-status"),
    path("license-status/", licensing_views.license_status, name="license-status-slash"),
    path("api/auth/status/", views.auth_status, name="auth-status"),
    path("api/auth/bootstrap-operator/", views.auth_bootstrap_operator, name="auth-bootstrap-operator"),
    path("api/auth/register/", views.auth_register, name="auth-register"),
    path("api/auth/login/", views.auth_login, name="auth-login"),
    path("api/auth/refresh/", views.auth_refresh, name="auth-refresh"),
    path("api/auth/me/", views.auth_me, name="auth-me"),
    path("api/auth/logout/", views.auth_logout, name="auth-logout"),
    path("api/billing/plans/", views.billing_plans, name="billing-plans"),
    path("api/billing/history/", views.billing_history, name="billing-history"),
    path("api/billing/checkout/", views.billing_checkout, name="billing-checkout"),
    path("api/users/", views.users_directory, name="users-directory"),
    path("api/users/<str:user_id>/credits/", views.user_grant_credits, name="user-grant-credits"),
    path("api/setup/status/", views.setup_status, name="setup-status"),
    path("api/setup/ocr-model/status/", views.setup_ocr_model_status, name="setup-ocr-model-status"),
    path("api/setup/ocr-model/download/", views.setup_ocr_model_download, name="setup-ocr-model-download"),
    path("api/setup/ocr-torch/status/", views.setup_ocr_torch_status, name="setup-ocr-torch-status"),
    path("api/setup/ocr-torch/install/", views.setup_ocr_torch_install, name="setup-ocr-torch-install"),
    path("api/setup/complete/", views.setup_complete, name="setup-complete"),
    path("api/settings/", views.settings_config, name="settings-config"),
    path("api/settings/reset-prompt/", views.settings_reset_prompt, name="settings-reset-prompt"),
    path("api/settings/reset-trisomy-prompt/", views.settings_reset_trisomy_prompt, name="settings-reset-trisomy-prompt"),
    path("api/settings/test/", views.settings_test_llm, name="settings-test-llm"),
    path("api/settings/test-ocr/", views.settings_test_ocr, name="settings-test-ocr"),
    path("api/logs/", views.logs_view, name="system-logs"),
    path("api/uploads/<path:object_key>", views.serve_protected_upload, name="protected-upload"),
    path("api/", include(router.urls)),
]

urlpatterns += static(settings.STATIC_URL, document_root=settings.STATIC_ROOT)