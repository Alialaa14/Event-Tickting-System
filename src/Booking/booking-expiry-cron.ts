import {Cron , CronExpression} from "@nestjs/schedule"
import { BookingService } from "./booking.service.ts"
export class BookingExpiryService {
    constructor(private readonly bookingService:BookingService){}
@Cron(CronExpression.EVERY_MINUTE)
 async expiryStaleBookings (){
    const staleBookings = await this.bookingService.getAllExpiredBooking()
    if (staleBookings==null) return 

    for (var i of staleBookings) {
       try{
        await this.bookingService.expireBooking(i.id)
       }
       catch(error){
        throw error
        //todo : i will handle exception later
       }
    }
 }



}
