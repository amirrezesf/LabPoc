from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter
from analysis.views import AnalysisJobViewSet

router = DefaultRouter()
router.register(r"jobs", AnalysisJobViewSet, basename="analysis-job")

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include(router.urls)),
]
