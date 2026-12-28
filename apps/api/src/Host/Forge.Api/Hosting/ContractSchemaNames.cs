using System.Text.Json.Serialization.Metadata;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Billing.Application.CashDesk;
using Forge.Modules.Billing.Application.Ledger;
using Forge.Modules.Billing.Application.Reconciliation;
using Forge.Modules.Billing.Application.Reminders;
using Forge.Modules.Billing.Application.Sales;
using Forge.Modules.Biometrics.Application;
using Forge.Modules.Catalog.Application.Plans;
using Forge.Modules.Catalog.Application.Trainers;
using Forge.Modules.Classes.Application.Attendance;
using Forge.Modules.Classes.Application.Classes;
using Forge.Modules.Classes.Application.FrontDesk;
using Forge.Modules.CsvImport.Application.Previews;
using Forge.Modules.CsvImport.Domain;
using Forge.Modules.Health;
using Forge.Modules.Identity.Application;
using Forge.Modules.Integrations.Application;
using Forge.Modules.Leads.Application.Leads;
using Forge.Modules.Leads.Application.Renewals;
using Forge.Modules.Media.Application;
using Forge.Modules.Members.Application;
using Forge.Modules.Members.Application.Members;
using Forge.Modules.Members.Application.Suspensions;
using Forge.Modules.Memberships.Application.Transfers;
using Forge.Modules.Memberships.Application.Writes;
using Forge.Modules.Operations.Application.Announcements;
using Forge.Modules.Operations.Application.Assets;
using Forge.Modules.Operations.Application.Complaints;
using Forge.Modules.Operations.Application.Expenses;
using Forge.Modules.Operations.Application.Inventory;
using Forge.Modules.Operations.Application.Maintenance;
using Forge.Modules.Organization.Application.Audit;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Application.Overview;
using Forge.Modules.Organization.Application.Preferences;
using Forge.Modules.Organization.Application.Settings;
using Forge.Modules.Organization.Application.Shifts;
using Forge.Modules.Portal.Application;
using Forge.Modules.Privacy.Application.Exports;
using Forge.Modules.Privacy.Application.Retention;
using Forge.Modules.Reports.Application.Alerts;
using Forge.Modules.Reports.Application.Insights;
using Forge.Modules.Workspaces.Application;
using Microsoft.AspNetCore.OpenApi;

namespace Forge.Api.Hosting;

/// <summary>
/// Maps .NET DTO types to the schema names used by <c>packages/api-contract/openapi.json</c>, so the generated document and the
/// frontend's generated <c>schema.d.ts</c> keep the same component names. Add an entry for every response/request
/// DTO a migrated module exposes.
/// </summary>
public static class ContractSchemaNames
{
    private static readonly Dictionary<Type, string> Names = new()
    {
        [typeof(HealthStatus)] = "HealthStatusDto",
        [typeof(ApiKeyItem)] = "ApiKeyDto",
        [typeof(ApiScope)] = "ApiScopeDto",
        [typeof(ApiKeyList)] = "ApiKeyListDto",
        [typeof(ApiKeyIssued)] = "ApiKeyIssuedDto",
        [typeof(CurrentApiKey)] = "CurrentApiKeyDto",
        [typeof(OverviewResult)] = "OverviewDto",
        [typeof(BranchSummary)] = "BranchSummaryDto",
        [typeof(BranchList)] = "BranchListDto",
        [typeof(CreatedBranch)] = "CreatedBranchDto",
        [typeof(BranchCreated)] = "BranchCreatedDto",
        [typeof(BranchHistoryItem)] = "BranchHistoryItemDto",
        [typeof(BranchHistoryPage)] = "BranchHistoryPageDto",
        [typeof(BranchOverviewItem)] = "BranchOverviewItemDto",
        [typeof(BranchOverviewTotal)] = "BranchOverviewTotalDto",
        [typeof(BranchOverview)] = "BranchOverviewDto",
        [typeof(SettingsBranch)] = "SettingsBranchDto",
        [typeof(IntegrationStatus)] = "IntegrationStatusDto",
        [typeof(BranchSettings)] = "BranchSettingsDto",
        [typeof(MyPreferences)] = "MyPreferencesDto",
        [typeof(AuditEventItem)] = "AuditEventDto",
        [typeof(AuditEventPage)] = "AuditEventPageDto",
        [typeof(AnnouncementItem)] = "AnnouncementDto",
        [typeof(AnnouncementPage)] = "AnnouncementPageDto",
        [typeof(AnnouncementCreated)] = "AnnouncementCreatedDto",
        [typeof(ExpenseItem)] = "ExpenseDto",
        [typeof(ExpensePage)] = "ExpensePageDto",
        [typeof(ExpenseCreated)] = "ExpenseCreatedDto",
        [typeof(ExpenseReversed)] = "ExpenseReversedDto",
        [typeof(InventoryItem)] = "InventoryItemDto",
        [typeof(InventoryPage)] = "InventoryPageDto",
        [typeof(InventoryItemCreated)] = "InventoryItemCreatedDto",
        [typeof(InventoryMovementCreated)] = "InventoryMovementDto",
        [typeof(AssetListItem)] = "AssetSummaryDto",
        [typeof(AssetPage)] = "AssetPageDto",
        [typeof(AssetRecord)] = "AssetDto",
        [typeof(MaintenanceTaskItem)] = "MaintenanceTaskDto",
        [typeof(MaintenanceTaskPage)] = "MaintenanceTaskPageDto",
        [typeof(MaintenanceTaskCreated)] = "MaintenanceTaskCreatedDto",
        [typeof(MaintenanceTaskUpdated)] = "MaintenanceTaskUpdatedDto",
        [typeof(InsightsSummary)] = "InsightsSummaryDto",
        [typeof(AttendancePoint)] = "AttendancePointDto",
        [typeof(MoneyPoint)] = "MoneyPointDto",
        [typeof(InsightsPrevious)] = "InsightsPreviousDto",
        [typeof(AttentionList)] = "AttentionListDto",
        [typeof(TrainerRecord)] = "TrainerDto",
        [typeof(TrainerPage)] = "TrainerPageDto",
        [typeof(TrainerDetail)] = "TrainerDetailDto",
        [typeof(AvailabilityWindow)] = "TrainerAvailabilityDto",
        [typeof(PlanRecord)] = "PlanDto",
        [typeof(PlanListItem)] = "PlanSummaryDto",
        [typeof(PlanPage)] = "PlanPageDto",
        [typeof(PlanVersionSummary)] = "PlanVersionSummaryDto",
        [typeof(PlanCreated)] = "PlanCreatedDto",
        [typeof(PlanVersionCreated)] = "PlanVersionCreatedDto",
        [typeof(LeadListItem)] = "LeadSummaryDto",
        [typeof(LeadPage)] = "LeadPageDto",
        [typeof(LeadActivityItem)] = "LeadActivityDto",
        [typeof(MatchingMember)] = "LeadMemberMatchDto",
        [typeof(LeadDetail)] = "LeadDetailDto",
        [typeof(LeadSaved)] = "LeadDto",
        [typeof(LeadActivityCreated)] = "LeadActivityCreatedDto",
        [typeof(RenewalItem)] = "RenewalDto",
        [typeof(RenewalPage)] = "RenewalPageDto",
        [typeof(FollowUpCreated)] = "RenewalFollowUpDto",
        [typeof(FollowUpClosed)] = "RenewalFollowUpClosedDto",
        [typeof(ClassItem)] = "ClassDto",
        [typeof(ClassListItem)] = "ClassSummaryDto",
        [typeof(ClassPage)] = "ClassPageDto",
        [typeof(BookingItem)] = "BookingDto",
        [typeof(ClassDetail)] = "ClassDetailDto",
        [typeof(BookingCancelled)] = "BookingCancelledDto",
        [typeof(Forge.Modules.Classes.Application.Attendance.AttendanceItem)] = "AttendanceDto",
        [typeof(AttendancePage)] = "AttendancePageDto",
        [typeof(RetentionDueItem)] = "RetentionDueDto",
        [typeof(RetentionDuePage)] = "RetentionDuePageDto",
        [typeof(LegalHoldCreated)] = "LegalHoldDto",
        [typeof(RetentionWipe)] = "RetentionWipeDto",
        [typeof(PrivacyExportCreated)] = "PrivacyExportDto",
        [typeof(ReconciliationIncident)] = "ReconciliationIncidentDto",
        [typeof(ReconciliationIncidentPage)] = "ReconciliationIncidentPageDto",
        [typeof(ReconciliationRun)] = "ReconciliationRunDto",
        [typeof(ReconciliationIncidentResolved)] = "ReconciliationIncidentResolvedDto",
        [typeof(ImportPreview)] = "ImportPreviewDto",
        [typeof(ImportRowError)] = "ImportRowErrorDto",
        [typeof(ImportApplied)] = "ImportAppliedDto",
        [typeof(InvoicePage)] = "InvoicePageDto",
        [typeof(InvoiceListItem)] = "InvoiceListItemDto",
        [typeof(InvoiceDetail)] = "InvoiceDetailDto",
        [typeof(InvoiceIssuedAs)] = "InvoiceIssuedAsDto",
        [typeof(InvoiceLineItem)] = "InvoiceLineDto",
        [typeof(InvoiceDiscount)] = "InvoiceDiscountDto",
        [typeof(InvoicePaymentItem)] = "InvoicePaymentDto",
        [typeof(InvoiceVoided)] = "InvoiceVoidedDto",
        [typeof(WaitingOnlinePayment)] = "WaitingOnlinePaymentDto",
        [typeof(PaymentPage)] = "PaymentPageDto",
        [typeof(PaymentListItem)] = "PaymentListItemDto",
        [typeof(PaymentDetail)] = "PaymentDetailDto",
        [typeof(PaymentAllocationItem)] = "PaymentAllocationDto",
        [typeof(PaymentRefundItem)] = "PaymentRefundDto",
        [typeof(PaymentRefundRequestItem)] = "PaymentRefundRequestDto",
        [typeof(PaymentRecorded)] = "PaymentRecordedDto",
        [typeof(RecordedPayment)] = "RecordedPaymentDto",
        [typeof(AllocationRow)] = "AllocationDto",
        [typeof(PaymentRefunded)] = "PaymentRefundedDto",
        [typeof(RefundRecord)] = "RefundDto",
        [typeof(SessionUser)] = "SessionUserDto",
        [typeof(IssuedSession)] = "IssuedSessionDto",
        [typeof(SessionState)] = "SessionResponseDto",
        [typeof(SetupBranch)] = "SetupBranchDto",
        [typeof(SetupOwner)] = "SetupOwnerDto",
        [typeof(SetupCompleted)] = "SetupCompletedDto",
        [typeof(LoginResult)] = "LoginResultDto",
        [typeof(LoggedOut)] = "LoggedOutDto",
        [typeof(PasswordChanged)] = "PasswordChangedDto",
        [typeof(BranchSwitched)] = "BranchSwitchedDto",
        [typeof(MfaStatus)] = "MfaStatusDto",
        [typeof(MfaSetup)] = "MfaSetupDto",
        [typeof(MfaEnabled)] = "MfaEnabledDto",
        [typeof(MfaReset)] = "MfaResetDto",
        [typeof(UserListItem)] = "UserListItemDto",
        [typeof(UserPage)] = "UserPageDto",
        [typeof(CreatedUser)] = "CreatedUserDto",
        [typeof(UserCreated)] = "UserCreatedDto",
        [typeof(UserBranchesChanged)] = "UserBranchesChangedDto",
        [typeof(UserUpdated)] = "UserUpdatedDto",
        [typeof(UserPasswordReset)] = "UserPasswordResetDto",
        [typeof(UserSessionItem)] = "UserSessionDto",
        [typeof(UserSessions)] = "UserSessionsDto",
        [typeof(SessionRevoked)] = "SessionRevokedDto",
        [typeof(MemberList)] = "MemberListDto",
        [typeof(MemberListItem)] = "MemberListItemDto",
        [typeof(CreatedMember)] = "CreatedMemberDto",
        [typeof(MemberDetail)] = "MemberDetailDto",
        [typeof(Forge.Modules.Members.Application.Members.AttendanceItem)] = "MemberAttendanceDto",
        [typeof(TrainerHistoryRow)] = "MemberTrainerHistoryDto",
        [typeof(UpcomingBookingItem)] = "MemberUpcomingBookingDto",
        [typeof(MembershipRow)] = "MemberMembershipDto",
        [typeof(OpenFreeze)] = "MembershipOpenFreezeDto",
        [typeof(MemberUpdated)] = "MemberUpdatedDto",
        [typeof(MemberHistory)] = "MemberHistoryDto",
        [typeof(MembershipEventRow)] = "MembershipEventDto",
        [typeof(DeletionRequestList)] = "DeletionRequestListDto",
        [typeof(DeletionRequestItem)] = "DeletionRequestDto",
        [typeof(MemberDeleteCheck)] = "MemberDeleteCheckDto",
        [typeof(MemberDeleted)] = "MemberDeletedDto",
        [typeof(MemberExport)] = "MemberExportDto",
        [typeof(PersonDetails)] = "PersonDetailsDto",
        [typeof(ExportedMember)] = "ExportedMemberDto",
        [typeof(ExportedInvoice)] = "ExportedInvoiceDto",
        [typeof(AttendanceExportRow)] = "ExportedAttendanceDto",
        [typeof(MemberAnonymized)] = "MemberAnonymizedDto",
        [typeof(Enrollment)] = "EnrollmentDto",
        [typeof(EnrolledMember)] = "EnrolledMemberDto",
        [typeof(MembershipSummary)] = "MembershipSummaryDto",
        [typeof(RecordedInvoice)] = "RecordedInvoiceDto",
        [typeof(Renewal)] = "MembershipRenewedDto",
        [typeof(MembershipFreeze)] = "MembershipFreezeDto",
        [typeof(MembershipChanged)] = "MembershipChangedDto",
        [typeof(MembershipCancelled)] = "MembershipCancelledDto",
        [typeof(CheckInRecorded)] = "CheckInDto",
        [typeof(BookingCreated)] = "BookingCreatedDto",
        [typeof(LeadConverted)] = "LeadConvertedDto",
        [typeof(WorkoutVersionItem)] = "WorkoutVersionDto",
        [typeof(WorkoutPlanItem)] = "WorkoutPlanDto",
        [typeof(WorkoutPlans)] = "WorkoutPlanListDto",
        [typeof(WorkoutPlanCreated)] = "WorkoutPlanCreatedDto",
        [typeof(WorkoutVersionCreated)] = "WorkoutVersionCreatedDto",
        [typeof(WorkoutVersionPublished)] = "WorkoutVersionPublishedDto",
        [typeof(ConsentItem)] = "ConsentDto",
        [typeof(ConsentGranted)] = "ConsentGrantedDto",
        [typeof(ConsentWithdrawn)] = "ConsentWithdrawnDto",
        [typeof(AssessmentItem)] = "AssessmentDto",
        [typeof(Assessments)] = "AssessmentListDto",
        [typeof(AssessmentCreated)] = "AssessmentCreatedDto",
        [typeof(PortalMember)] = "PortalMemberDto",
        [typeof(PortalMembership)] = "PortalMembershipDto",
        [typeof(PortalFreeze)] = "PortalFreezeDto",
        [typeof(PortalInvoice)] = "PortalInvoiceDto",
        [typeof(PortalAttendance)] = "PortalAttendanceDto",
        [typeof(PortalBooking)] = "PortalBookingDto",
        [typeof(PortalAnnouncement)] = "PortalAnnouncementDto",
        [typeof(MemberPortal)] = "MemberPortalDto",
        [typeof(PortalHome)] = "PortalDto",
        [typeof(DeletionRequested)] = "DeletionRequestedDto",
        [typeof(AssignedMember)] = "TrainerPortalMemberDto",
        [typeof(TrainerClass)] = "TrainerPortalClassDto",
        [typeof(TrainerTask)] = "TrainerPortalTaskDto",
        [typeof(TrainerAnnouncement)] = "TrainerPortalAnnouncementDto",
        [typeof(TrainerPortal)] = "TrainerPortalDto",
        [typeof(EnrollWorkspace)] = "EnrollWorkspaceDto",
        [typeof(ProviderItem)] = "ProviderConnectorDto",
        [typeof(OnlinePayment)] = "OnlinePaymentDto",
        [typeof(ProviderList)] = "ProviderConnectorListDto",
        [typeof(ProviderSaved)] = "ProviderConnectorSavedDto",
        [typeof(MessagingConsent)] = "MessagingConsentDto",
        [typeof(MessagingConsentUpdated)] = "MessagingConsentUpdatedDto",
        [typeof(ReminderItem)] = "ReminderJobDto",
        [typeof(ReminderQueued)] = "ReminderQueuedDto",
        [typeof(ReminderDeduplicated)] = "ReminderDeduplicatedDto",
        [typeof(ReminderDispatch)] = "ReminderDispatchDto",
        [typeof(WebhookDuplicate)] = "PaymentWebhookDuplicateDto",
        [typeof(WebhookProcessed)] = "PaymentWebhookProcessedDto",
        [typeof(WebhookItem)] = "PaymentWebhookEventDto",
        [typeof(BiometricConnectorItem)] = "BiometricConnectorDto",
        [typeof(BiometricDeviceItem)] = "BiometricDeviceDto",
        [typeof(BiometricState)] = "BiometricStateDto",
        [typeof(BiometricDevicesSynced)] = "BiometricDevicesSyncedDto",
        [typeof(BiometricDeviceMessage)] = "BiometricDeviceMessageDto",
        [typeof(BiometricDeviceRevocation)] = "BiometricDeviceRevocationDto",
        [typeof(BiometricCommandList)] = "BiometricCommandListDto",
        [typeof(BiometricMappingItem)] = "BiometricMappingDto",
        [typeof(BiometricMappingList)] = "BiometricMappingListDto",
        [typeof(BiometricMappingEnrolled)] = "BiometricMappingEnrolledDto",
        [typeof(BiometricMappingSaved)] = "BiometricMappingSavedDto",
        [typeof(BiometricMappingDeleted)] = "BiometricMappingDeletedDto",
        [typeof(BiometricReconcileSummary)] = "BiometricReconcileSummaryDto",
        [typeof(BiometricDeviceUserItem)] = "BiometricDeviceUserDto",
        [typeof(BiometricDeviceUserList)] = "BiometricDeviceUserListDto",
        [typeof(BiometricPunchItem)] = "BiometricPunchDto",
        [typeof(BiometricPunchList)] = "BiometricPunchListDto",
        [typeof(BiometricIngestSummary)] = "BiometricIngestSummaryDto",
        [typeof(BiometricPunchDismissed)] = "BiometricPunchDismissedDto",
        [typeof(BiometricPunchResolved)] = "BiometricPunchResolvedDto",
        [typeof(CheckedOut)] = "CheckOutDto",
        [typeof(Occupancy)] = "OccupancyDto",
        [typeof(Occupant)] = "OccupantDto",
        [typeof(MemberSuspensionItem)] = "MemberSuspensionDto",
        [typeof(MemberSuspensionChanged)] = "MemberSuspensionChangedDto",
        [typeof(InactiveMemberList)] = "InactiveMembersDto",
        [typeof(InactiveMemberItem)] = "InactiveMemberDto",
        [typeof(Complaint)] = "ComplaintDto",
        [typeof(ComplaintPage)] = "ComplaintPageDto",
        [typeof(SalePriceSet)] = "SalePriceDto",
        [typeof(StaffShift)] = "ShiftDto",
        [typeof(StaffShiftList)] = "ShiftPageDto",
        [typeof(CashDeskState)] = "CashDeskDto",
        [typeof(CashSession)] = "CashSessionDto",
        [typeof(SaleCreated)] = "SaleCreatedDto",
        [typeof(OverdueReminderRun)] = "OverdueRemindersDto",
        [typeof(PlanChanged)] = "PlanChangedDto",
        [typeof(MemberTransferred)] = "MemberTransferredDto",
        [typeof(PreviousMembership)] = "PreviousMembershipDto",
        [typeof(AutoRenewRun)] = "AutoRenewRunDto",
        [typeof(AutoRenewed)] = "AutoRenewedDto",
        [typeof(AutoRenewSkipped)] = "AutoRenewSkippedDto",
        [typeof(OwnerAlerts)] = "OwnerAlertsDto",
        [typeof(ExpiringPlansAlert)] = "ExpiringPlansAlertDto",
        [typeof(ExpiringPlan)] = "ExpiringPlanAlertDto",
        [typeof(OverdueDuesAlert)] = "OverdueDuesAlertDto",
        [typeof(OverdueInvoice)] = "OverdueInvoiceAlertDto",
        [typeof(InactiveMembersAlert)] = "InactiveMembersAlertDto",
        [typeof(FailedPaymentsAlert)] = "FailedPaymentsAlertDto",
        [typeof(BackgroundJob)] = "BackgroundJobDto",
        [typeof(BackgroundJobsAlert)] = "BackgroundJobsAlertDto",
        [typeof(FailedPayment)] = "FailedPaymentAlertDto",
        [typeof(MediaLibraryItem)] = "MediaLibraryDto",
        [typeof(MediaLibrarySaved)] = "MediaLibrarySavedDto",
        [typeof(MediaVideoItem)] = "MediaVideoDto",
        [typeof(MediaVideoList)] = "MediaVideoListDto",
        [typeof(MediaUploadTicket)] = "MediaUploadTicketDto",
        [typeof(MediaUploadCreated)] = "MediaUploadCreatedDto",
        [typeof(MediaPlayback)] = "MediaPlaybackDto",
        [typeof(MediaWebhookReceived)] = "MediaWebhookReceivedDto",
    };

    public static string? For(JsonTypeInfo typeInfo)
    {
        ArgumentNullException.ThrowIfNull(typeInfo);
        return Names.TryGetValue(typeInfo.Type, out var name) ? name : OpenApiOptions.CreateDefaultSchemaReferenceId(typeInfo);
    }
}
